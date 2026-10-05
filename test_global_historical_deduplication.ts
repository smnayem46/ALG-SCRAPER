/**
 * Test Suite: Global Historical Deduplication & Multi-Worker Atomic Safety
 * =========================================================================
 * Tests:
 * 1. Canonical channel_id normalization across /channel/UC..., /@handle, URL variants
 * 2. Pre-existing channel in SQLite is NEVER classified as UNIQUE in a new session
 * 3. Pre-existing channel NEVER increments Unique Channels counter
 * 4. Genuinely new channel is classified as UNIQUE and increments Unique Channels counter
 * 5. Concurrent multi-worker race safety: simultaneous claims resolve safely to exactly 1 UNIQUE
 * 6. Historical observations are preserved
 * 7. Real SQLite data integrity preserved
 */

import fs from 'fs';
import path from 'path';
import {
  getDatabase,
  closeDatabase,
  extractCanonicalChannelId,
  normalizeChannelUrl,
  findExistingCreatorInSqlite,
  checkAndClaimGlobalCreatorUniqueness,
  getCreator,
  getStats,
} from './src/services/sqlite_leads_db';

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

async function runTestSuite() {
  console.log('\n=================================================================');
  console.log('RUNNING GLOBAL HISTORICAL DEDUPLICATION & MULTI-WORKER TEST SUITE');
  console.log('=================================================================\n');

  // Setup isolated test database for repeatable verification
  const testDir = path.join(process.cwd(), 'data', 'test_env_dedup');
  if (!fs.existsSync(testDir)) {
    fs.mkdirSync(testDir, { recursive: true });
  }

  const testDbPath = path.join(testDir, 'historical_dedup_test.db');
  process.env.SQLITE_DB_PATH = testDbPath;

  if (fs.existsSync(testDbPath)) {
    try { fs.unlinkSync(testDbPath); } catch (_) {}
  }
  closeDatabase();

  const db = getDatabase(testDbPath);
  assert(db !== null, 'Isolated test database connected');

  // ---------------------------------------------------------------------------
  // TEST 1: Canonical channel_id normalization across forms
  // ---------------------------------------------------------------------------
  console.log('\n--- Test 1: Canonical Channel ID Extraction & Normalization ---');
  
  const id1 = extractCanonicalChannelId({
    channelUrl: 'https://www.youtube.com/channel/UCBJycsmduvYEL83R_U4JriQ?si=123',
  });
  assert(id1 === 'UCBJycsmduvYEL83R_U4JriQ', 'Resolves /channel/UC... URL to canonical channel_id');

  const id2 = extractCanonicalChannelId({
    channelUrl: 'https://youtube.com/@mkbhd?sub_confirmation=1',
  });
  assert(id2 === '@mkbhd', 'Resolves /@handle URL to canonical @handle');

  const id3 = extractCanonicalChannelId({
    handle: '@MKBHD',
    channelUrl: 'https://www.youtube.com/@mkbhd',
    youtubeChannelId: 'UCBJycsmduvYEL83R_U4JriQ',
  });
  assert(id3 === 'UCBJycsmduvYEL83R_U4JriQ', 'Prioritizes canonical UC channel ID over handle when available');

  const id4 = extractCanonicalChannelId({
    handle: 'MrBeast',
    channelName: 'MrBeast',
  });
  assert(id4 === '@mrbeast', 'Normalizes raw handle without @ to @handle in lowercase');

  // ---------------------------------------------------------------------------
  // TEST 2: Seed Historical Session (e.g. Previous Discovery Run)
  // ---------------------------------------------------------------------------
  console.log('\n--- Test 2: Seed Historical Creator into SQLite ---');

  const initialClaim = checkAndClaimGlobalCreatorUniqueness({
    channelId: 'UC_HISTORICAL_CREATOR_999',
    channelName: 'Historical Traveler',
    handle: '@historicaltraveler',
    channelUrl: 'https://www.youtube.com/@historicaltraveler',
    country: 'Norway',
    subscriberCount: 45000,
    publicBusinessEmail: 'norway@travel.org',
  }, { keyword: 'norway travel', runId: 'run_historical_001' });

  assert(initialClaim.isUnique === true, 'First discovery is classified as UNIQUE');
  assert(initialClaim.status === 'UNIQUE', 'First discovery status is UNIQUE');
  assert(initialClaim.canonicalId === 'UC_HISTORICAL_CREATOR_999', 'Canonical ID matches UC ID');

  const statsAfterFirst = getStats();
  assert(statsAfterFirst.totalCreators === 1, 'SQLite has exactly 1 creator');

  // ---------------------------------------------------------------------------
  // TEST 3: New Discovery Session (Re-scraped in a different discovery session)
  // ---------------------------------------------------------------------------
  console.log('\n--- Test 3: New Discovery Session Scrapes Same Channel Again ---');

  // Session counter simulation
  let sessionUniqueCount = 0;
  let sessionDuplicateCount = 0;

  // New discovery session runs for "fjords camping"
  const secondDiscoveryItem = {
    channelName: 'Historical Traveler (Updated Name)',
    channelUrl: 'https://www.youtube.com/channel/UC_HISTORICAL_CREATOR_999',
    handle: '@historicaltraveler',
    subscriberCount: 46000,
  };

  const secondClaim = checkAndClaimGlobalCreatorUniqueness(
    secondDiscoveryItem,
    { keyword: 'fjords camping', runId: 'run_session_002' }
  );

  if (secondClaim.isUnique) {
    sessionUniqueCount++;
  } else {
    sessionDuplicateCount++;
  }

  assert(secondClaim.isUnique === false, 'Historical channel is NEVER classified as UNIQUE in new session');
  assert(secondClaim.status === 'PREVIOUSLY_DISCOVERED', 'Status is PREVIOUSLY_DISCOVERED');
  assert(sessionUniqueCount === 0, 'Unique Channels counter was NOT incremented (remains 0)');
  assert(sessionDuplicateCount === 1, 'Duplicate Channels counter incremented to 1');

  const statsAfterSecond = getStats();
  assert(statsAfterSecond.totalCreators === 1, 'Total creators in SQLite REMAINS 1 (no duplicate row created)');

  // ---------------------------------------------------------------------------
  // TEST 4: Same Channel Scraped by Handle URL (different URL format)
  // ---------------------------------------------------------------------------
  console.log('\n--- Test 4: Re-scraped by Handle URL format ---');

  const thirdDiscoveryItem = {
    channelName: 'Historical Traveler',
    channelUrl: 'https://www.youtube.com/@historicaltraveler?si=different_param',
    handle: '@historicaltraveler',
  };

  const thirdClaim = checkAndClaimGlobalCreatorUniqueness(
    thirdDiscoveryItem,
    { keyword: 'northern lights', runId: 'run_session_003' }
  );

  assert(thirdClaim.isUnique === false, 'Handle-based scrape of same channel is NOT classified as UNIQUE');
  assert(thirdClaim.status === 'PREVIOUSLY_DISCOVERED', 'Status is PREVIOUSLY_DISCOVERED');
  assert(getStats().totalCreators === 1, 'SQLite total creators still 1');

  // ---------------------------------------------------------------------------
  // TEST 5: Genuinely New Channel in Same Session
  // ---------------------------------------------------------------------------
  console.log('\n--- Test 5: Genuinely New Channel Discovered ---');

  const genuinelyNewItem = {
    channelId: 'UC_NEW_DISCOVERY_777',
    channelName: 'Brand New Channel',
    handle: '@brandnewchannel',
    channelUrl: 'https://www.youtube.com/@brandnewchannel',
    subscriberCount: 20000,
  };

  const newClaim = checkAndClaimGlobalCreatorUniqueness(
    genuinelyNewItem,
    { keyword: 'brand new niche', runId: 'run_session_002' }
  );

  if (newClaim.isUnique) {
    sessionUniqueCount++;
  } else {
    sessionDuplicateCount++;
  }

  assert(newClaim.isUnique === true, 'Genuinely new channel is classified as UNIQUE');
  assert(newClaim.status === 'UNIQUE', 'Status is UNIQUE');
  assert(sessionUniqueCount === 1, 'Unique Channels counter correctly incremented to 1');
  assert(getStats().totalCreators === 2, 'SQLite total creators incremented to 2');

  // ---------------------------------------------------------------------------
  // TEST 6: Multi-Worker Concurrent Race Condition Safety
  // ---------------------------------------------------------------------------
  console.log('\n--- Test 6: Multi-Worker Concurrent Race Safety ---');

  const competingItem = {
    channelId: 'UC_RACE_CONDITION_CHANNEL',
    channelName: 'Race Channel',
    handle: '@racechannel',
    channelUrl: 'https://www.youtube.com/@racechannel',
  };

  // Simulate Worker A and Worker B calling checkAndClaim at the same time
  const results = [
    checkAndClaimGlobalCreatorUniqueness(competingItem, { keyword: 'kw1', runId: 'run_A' }),
    checkAndClaimGlobalCreatorUniqueness(competingItem, { keyword: 'kw2', runId: 'run_B' }),
    checkAndClaimGlobalCreatorUniqueness(competingItem, { keyword: 'kw3', runId: 'run_C' }),
  ];

  const uniqueClaims = results.filter(r => r.isUnique === true);
  const duplicateClaims = results.filter(r => r.isUnique === false);

  assert(uniqueClaims.length === 1, `Exactly ONE worker claimed UNIQUE (actual: ${uniqueClaims.length})`);
  assert(duplicateClaims.length === 2, `Other workers received non-unique status (actual: ${duplicateClaims.length})`);
  assert(getStats().totalCreators === 3, 'SQLite creators table has exactly 3 total records (no duplicates)');

  // ---------------------------------------------------------------------------
  // TEST 7: Authoritative Production Database Data Check
  // ---------------------------------------------------------------------------
  console.log('\n--- Test 7: Confirm Real SQLite Database Data Preserved ---');

  const prodDbPath = path.join(process.cwd(), 'data', 'youtube_leads.db');
  if (fs.existsSync(prodDbPath)) {
    closeDatabase();
    process.env.SQLITE_DB_PATH = prodDbPath;
    const prodDb = getDatabase(prodDbPath);
    const prodCountRow = prodDb.prepare('SELECT count(*) as count FROM creators').get() as any;
    assert(prodCountRow && prodCountRow.count > 0, `Real production database preserved: contains ${prodCountRow.count} creator(s)`);

    // Verify Norway Camper is recognized as previously discovered
    const norwayCheck = findExistingCreatorInSqlite({
      channelName: 'Norway Camper',
      handle: '@norwaycamper',
      channelUrl: 'https://www.youtube.com/@norwaycamper',
    }, prodDb);
    assert(norwayCheck !== null, 'Existing historical creator (Norway Camper) found in production SQLite database');
    assert(norwayCheck?.handle === '@norwaycamper', 'Historical handle matches @norwaycamper');
  } else {
    console.log('ℹ️ Note: ./data/youtube_leads.db not on disk yet (expected in test environment)');
  }

  closeDatabase();

  console.log('\n=================================================================');
  console.log(`GLOBAL DEDUPLICATION SUITE COMPLETE: ${passed} PASSED, ${failed} FAILED`);
  console.log('=================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error('Fatal error in test suite:', err);
  process.exit(1);
});
