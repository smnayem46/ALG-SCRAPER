/**
 * Test Suite: SQLite Duplicate Detection & URL Fallback Identity Verification
 * ===========================================================================
 * Strictly isolated test database (NEVER touches production database).
 *
 * Requirements:
 * 1. Discover UC_TEST_DUPLICATE_001 with keyword A, B, C:
 *    - total creators = 1
 *    - keyword associations = 3
 *    - discovery events = 3
 * 2. Re-discover UC_TEST_DUPLICATE_001 with keyword A:
 *    - total creators remains 1
 *    - keyword associations remains 3
 *    - discovery event count increases by 1 (to 4)
 * 3. Discover different channel UC_TEST_DUPLICATE_002:
 *    - total creators = 2
 * 4. Equivalent channel URLs when channel_id is temporarily unavailable:
 *    - https://www.youtube.com/@techlead?si=tracking123/
 *    - https://youtube.com/@techlead
 *    - http://m.youtube.com/@TechLead/
 *    Confirm they all resolve to the same canonical identity and do NOT create duplicate rows.
 * 5. Verify getStats() reports all required diagnostic properties:
 *    - totalCreators
 *    - qualifiedCount
 *    - verifiedEmailsCount
 *    - totalSnapshots
 *    - totalKeywordsLinked
 *    - totalDiscoveryEvents
 *    - dbPath
 *    - backupDir
 *    - driver
 * 6. Verify save return object contains:
 *    { newCreators, duplicateCreators, updatedCreators, newKeywordLinks, discoveryEvents }
 */

import fs from 'fs';
import path from 'path';
import {
  getDatabase,
  closeDatabase,
  saveScrapedJob,
  saveCreators,
  getCreator,
  getCreatorKeywords,
  getDiscoveryEvents,
  getStats,
  normalizeChannelUrl,
  extractCanonicalChannelId,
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
  console.log('RUNNING ISOLATED SQLITE DUPLICATION & URL IDENTITY TESTS');
  console.log('=================================================================\n');

  // Use a strictly isolated test database
  const isolatedDir = path.join(process.cwd(), 'data', 'test_env');
  const isolatedDbPath = path.join(isolatedDir, 'isolated_duplicate_test.db');
  process.env.SQLITE_DB_PATH = isolatedDbPath;

  // Clean prior test artifact if exists
  if (fs.existsSync(isolatedDbPath)) {
    try { fs.unlinkSync(isolatedDbPath); } catch (_) {}
  }
  closeDatabase();

  const db = getDatabase(isolatedDbPath);
  assert(db !== null, 'Isolated test database initialized');
  assert(fs.existsSync(isolatedDbPath), 'Isolated test db file exists on disk');

  // -------------------------------------------------------------------------
  // TEST STEP 1: Discover UC_TEST_DUPLICATE_001 with keyword A, B, C
  // -------------------------------------------------------------------------
  console.log('\n--- Step 1: Discover UC_TEST_DUPLICATE_001 with keyword A ---');
  const resKwA = saveScrapedJob({
    keyword: 'keyword A',
    discovered: [
      {
        channel_id: 'UC_TEST_DUPLICATE_001',
        channel_name: 'Tech Duo',
        subscriber_count: 50000,
        subscriber_status: 'VERIFIED',
        business_email: 'duo@tech.io',
        email_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });

  assert(resKwA.success === true, 'Save keyword A succeeded');
  assert(resKwA.newCreators === 1, `newCreators is 1 (actual: ${resKwA.newCreators})`);
  assert(resKwA.duplicateCreators === 0, `duplicateCreators is 0 (actual: ${resKwA.duplicateCreators})`);
  assert(resKwA.newKeywordLinks === 1, `newKeywordLinks is 1 (actual: ${resKwA.newKeywordLinks})`);
  assert(resKwA.discoveryEvents === 1, `discoveryEvents is 1 (actual: ${resKwA.discoveryEvents})`);

  let stats = getStats();
  assert(stats.totalCreators === 1, `Total creators = 1 after keyword A (actual: ${stats.totalCreators})`);

  console.log('\n--- Step 2: Discover UC_TEST_DUPLICATE_001 with keyword B ---');
  const resKwB = saveScrapedJob({
    keyword: 'keyword B',
    discovered: [
      {
        channel_id: 'UC_TEST_DUPLICATE_001',
        channel_name: 'Tech Duo Updated Name',
        subscriber_count: 50000,
        subscriber_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });

  assert(resKwB.success === true, 'Save keyword B succeeded');
  assert(resKwB.newCreators === 0, `newCreators is 0 (actual: ${resKwB.newCreators})`);
  assert(resKwB.duplicateCreators === 1, `duplicateCreators is 1 (actual: ${resKwB.duplicateCreators})`);
  assert(resKwB.newKeywordLinks === 1, `newKeywordLinks is 1 (actual: ${resKwB.newKeywordLinks})`);
  assert(resKwB.discoveryEvents === 1, `discoveryEvents is 1 (actual: ${resKwB.discoveryEvents})`);

  stats = getStats();
  assert(stats.totalCreators === 1, `Total creators still = 1 after keyword B (actual: ${stats.totalCreators})`);

  console.log('\n--- Step 3: Discover UC_TEST_DUPLICATE_001 with keyword C ---');
  const resKwC = saveScrapedJob({
    keyword: 'keyword C',
    discovered: [
      {
        channel_id: 'UC_TEST_DUPLICATE_001',
        channel_name: 'Tech Duo Altered Handle',
        handle: '@techduo_alt',
        subscriber_count: 50000,
        subscriber_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });

  assert(resKwC.success === true, 'Save keyword C succeeded');
  assert(resKwC.newCreators === 0, `newCreators is 0 (actual: ${resKwC.newCreators})`);
  assert(resKwC.duplicateCreators === 1, `duplicateCreators is 1 (actual: ${resKwC.duplicateCreators})`);
  assert(resKwC.newKeywordLinks === 1, `newKeywordLinks is 1 (actual: ${resKwC.newKeywordLinks})`);
  assert(resKwC.discoveryEvents === 1, `discoveryEvents is 1 (actual: ${resKwC.discoveryEvents})`);

  // Verify Expected after keywords A, B, C:
  // total creators = 1
  // keyword associations = 3
  // discovery events = 3
  stats = getStats();
  const kwList1 = getCreatorKeywords('UC_TEST_DUPLICATE_001');
  const evList1 = getDiscoveryEvents({ channelId: 'UC_TEST_DUPLICATE_001' });

  assert(stats.totalCreators === 1, `Expected total creators = 1 (actual: ${stats.totalCreators})`);
  assert(kwList1.length === 3, `Expected keyword associations = 3 (actual: ${kwList1.length})`);
  assert(evList1.length === 3, `Expected discovery events = 3 (actual: ${evList1.length})`);

  // -------------------------------------------------------------------------
  // TEST STEP 4: Discover same channel again with keyword A
  // -------------------------------------------------------------------------
  console.log('\n--- Step 4: Re-discover UC_TEST_DUPLICATE_001 with keyword A again ---');
  const resKwARepeat = saveScrapedJob({
    keyword: 'keyword A',
    discovered: [
      {
        channel_id: 'UC_TEST_DUPLICATE_001',
        channel_name: 'Tech Duo',
        subscriber_count: 50000,
        subscriber_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });

  assert(resKwARepeat.success === true, 'Re-save keyword A succeeded');
  assert(resKwARepeat.newCreators === 0, `newCreators is 0 on duplicate (actual: ${resKwARepeat.newCreators})`);
  assert(resKwARepeat.duplicateCreators === 1, `duplicateCreators is 1 on duplicate (actual: ${resKwARepeat.duplicateCreators})`);
  assert(resKwARepeat.newKeywordLinks === 0, `newKeywordLinks is 0 because keyword A already linked (actual: ${resKwARepeat.newKeywordLinks})`);
  assert(resKwARepeat.discoveryEvents === 1, `discoveryEvents is 1 (actual: ${resKwARepeat.discoveryEvents})`);

  stats = getStats();
  const kwListAfterRepeat = getCreatorKeywords('UC_TEST_DUPLICATE_001');
  const evListAfterRepeat = getDiscoveryEvents({ channelId: 'UC_TEST_DUPLICATE_001' });

  assert(stats.totalCreators === 1, `Expected total creators REMAINS 1 (actual: ${stats.totalCreators})`);
  assert(kwListAfterRepeat.length === 3, `Expected keyword associations REMAINS 3 (actual: ${kwListAfterRepeat.length})`);
  assert(evListAfterRepeat.length === 4, `Expected discovery event count INCREASES by 1 to 4 (actual: ${evListAfterRepeat.length})`);

  // -------------------------------------------------------------------------
  // TEST STEP 5: Test another completely different channel UC_TEST_DUPLICATE_002
  // -------------------------------------------------------------------------
  console.log('\n--- Step 5: Discover completely different channel UC_TEST_DUPLICATE_002 ---');
  const resChannel2 = saveScrapedJob({
    keyword: 'keyword X',
    discovered: [
      {
        channel_id: 'UC_TEST_DUPLICATE_002',
        channel_name: 'Global Ventures',
        subscriber_count: 82000,
        subscriber_status: 'VERIFIED',
        business_email: 'ventures@global.org',
        email_status: 'VERIFIED',
        country: 'Canada',
        country_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });

  assert(resChannel2.success === true, 'Save second channel succeeded');
  assert(resChannel2.newCreators === 1, 'Second channel counted as new creator');

  stats = getStats();
  assert(stats.totalCreators === 2, `Expected total creators = 2 (actual: ${stats.totalCreators})`);

  // -------------------------------------------------------------------------
  // TEST STEP 6: Equivalent channel URLs resolve to the same fallback identity
  // -------------------------------------------------------------------------
  console.log('\n--- Step 6: Equivalent Channel URLs Fallback Identity ---');
  const urlVariant1 = 'https://www.youtube.com/@techlead?si=abc1234567/';
  const urlVariant2 = 'https://youtube.com/@techlead';
  const urlVariant3 = 'http://m.youtube.com/@TechLead/';

  const norm1 = normalizeChannelUrl(urlVariant1);
  const norm2 = normalizeChannelUrl(urlVariant2);
  const norm3 = normalizeChannelUrl(urlVariant3);

  assert(norm1 === 'https://www.youtube.com/@techlead', `URL 1 normalized correctly: ${norm1}`);
  assert(norm2 === 'https://www.youtube.com/@techlead', `URL 2 normalized correctly: ${norm2}`);
  assert(norm3 === 'https://www.youtube.com/@techlead', `URL 3 normalized correctly: ${norm3}`);
  assert(norm1 === norm2 && norm2 === norm3, 'All 3 equivalent URLs normalize to the exact same canonical string');

  // Insert channel with fallback URL identity (channel_id unavailable)
  const saveUrl1 = saveScrapedJob({
    keyword: 'coding tutorial',
    discovered: [
      {
        channel_url: urlVariant1,
        channel_name: 'TechLead Channel',
        subscriber_count: 1400000,
        subscriber_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });
  assert(saveUrl1.newCreators === 1, 'First URL variant inserted as new creator');

  const statsAfterUrl1 = getStats();
  const creatorCountBefore = statsAfterUrl1.totalCreators;

  // Insert equivalent URL variant 2 (channel_id unavailable)
  const saveUrl2 = saveScrapedJob({
    keyword: 'software engineering',
    discovered: [
      {
        channel_url: urlVariant2,
        channel_name: 'TechLead Altered Name',
        subscriber_count: 1400000,
        subscriber_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });
  assert(saveUrl2.newCreators === 0, 'Second URL variant NOT inserted as new creator');
  assert(saveUrl2.duplicateCreators === 1, 'Second URL variant recognized as duplicate');

  // Insert equivalent URL variant 3 (channel_id unavailable)
  const saveUrl3 = saveScrapedJob({
    keyword: 'programming life',
    discovered: [
      {
        channel_url: urlVariant3,
        channel_name: 'TechLead Mobile Link',
        subscriber_count: 1400000,
        subscriber_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });
  assert(saveUrl3.newCreators === 0, 'Third URL variant NOT inserted as new creator');
  assert(saveUrl3.duplicateCreators === 1, 'Third URL variant recognized as duplicate');

  const statsAfterAllUrls = getStats();
  assert(
    statsAfterAllUrls.totalCreators === creatorCountBefore,
    `Equivalent URLs did NOT increase creator count (remains ${creatorCountBefore})`
  );

  // -------------------------------------------------------------------------
  // TEST STEP 7: Verify getStats() Diagnostic Capabilities
  // -------------------------------------------------------------------------
  console.log('\n--- Step 7: Verify getStats() Diagnostic Capabilities ---');
  const fullStats = getStats();
  console.log('getStats() output:', JSON.stringify(fullStats, null, 2));

  assert(typeof fullStats.totalCreators === 'number', 'getStats reports totalCreators');
  assert(typeof fullStats.qualifiedCount === 'number', 'getStats reports qualifiedCount');
  assert(typeof fullStats.verifiedEmailsCount === 'number', 'getStats reports verifiedEmailsCount');
  assert(typeof fullStats.totalSnapshots === 'number', 'getStats reports totalSnapshots');
  assert(typeof fullStats.totalKeywordsLinked === 'number', 'getStats reports totalKeywordsLinked');
  assert(typeof fullStats.totalDiscoveryEvents === 'number', 'getStats reports totalDiscoveryEvents');
  assert(typeof fullStats.dbPath === 'string' && fullStats.dbPath.length > 0, 'getStats reports dbPath');
  assert(typeof fullStats.backupDir === 'string' && fullStats.backupDir.length > 0, 'getStats reports backupDir');
  assert(typeof fullStats.driver === 'string' && fullStats.driver.length > 0, 'getStats reports driver');

  // -------------------------------------------------------------------------
  // TEST STEP 8: Clean up isolated test database
  // -------------------------------------------------------------------------
  closeDatabase();
  try {
    if (fs.existsSync(isolatedDbPath)) fs.unlinkSync(isolatedDbPath);
  } catch (_) {}

  console.log('\n=================================================================');
  console.log(`DUPLICATE VERIFICATION SUITE: ${passed} PASSED, ${failed} FAILED`);
  console.log('=================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error('Fatal error during test execution:', err);
  process.exit(1);
});
