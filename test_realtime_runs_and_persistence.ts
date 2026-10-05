/**
 * Comprehensive Test Suite for Parts 22, 23, and 24:
 * Real-time Persistence, Deduplication, and Per-Run Storage
 * =================================================================
 * STRICTLY ISOLATED TEST ENVIRONMENT (NEVER TOUCHES PRODUCTION DATA)
 */

import fs from 'fs';
import path from 'path';
import {
  getDatabase,
  closeDatabase,
  saveScrapedJob,
  getCreator,
  getCreatorKeywords,
  getDiscoveryEvents,
  getStats,
  resolveRunsDir,
  formatRunId,
  getRunCsvPath,
  getRunMetadataPath,
  initRun,
  recordRunResults,
  completeRun,
  getRunMetadata,
  listRuns,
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
  console.log('=================================================================');
  console.log('STARTING REAL-TIME PERSISTENCE, RUNS & DEDUPLICATION TEST SUITE');
  console.log('=================================================================\n');

  // Setup isolated test environment
  const testBaseDir = path.join(process.cwd(), 'data', 'test_env_runs');
  if (!fs.existsSync(testBaseDir)) {
    fs.mkdirSync(testBaseDir, { recursive: true });
  }

  const testDbPath = path.join(testBaseDir, 'test_leads.db');
  const testRunsDir = path.join(testBaseDir, 'runs');

  process.env.SQLITE_DB_PATH = testDbPath;
  process.env.SQLITE_RUNS_DIR = testRunsDir;

  // Clean prior artifacts
  if (fs.existsSync(testDbPath)) {
    try { fs.unlinkSync(testDbPath); } catch (_) {}
  }
  if (fs.existsSync(testRunsDir)) {
    try {
      const files = fs.readdirSync(testRunsDir);
      for (const f of files) fs.unlinkSync(path.join(testRunsDir, f));
    } catch (_) {}
  }
  closeDatabase();

  resolveRunsDir(testRunsDir);
  const db = getDatabase(testDbPath);
  assert(db !== null, 'Isolated test database created successfully');
  assert(fs.existsSync(testRunsDir), 'Isolated runs directory created successfully');

  // =========================================================================
  // PART 22 — DEDUPLICATION TEST
  // =========================================================================
  console.log('\n--- PART 22: Deduplication & Multi-Keyword Identity ---');

  // 1. Discover UC_TEST_DUPLICATE_001 using keyword A, B, C
  console.log('1. Discover UC_TEST_DUPLICATE_001 with keyword A, B, C');
  const jobKwA = saveScrapedJob({
    keyword: 'keyword A',
    discovered: [
      {
        channel_id: 'UC_TEST_DUPLICATE_001',
        channel_name: 'Alpha Stream',
        subscriber_count: 45000,
        subscriber_status: 'VERIFIED',
        business_email: 'alpha@stream.com',
        email_status: 'VERIFIED',
        country: 'Germany',
        country_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });
  assert(jobKwA.success === true, 'Keyword A saved');

  const jobKwB = saveScrapedJob({
    keyword: 'keyword B',
    discovered: [
      {
        channel_id: 'UC_TEST_DUPLICATE_001',
        channel_name: 'Alpha Stream - Updated Name',
        subscriber_count: 45000,
        subscriber_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });
  assert(jobKwB.success === true, 'Keyword B saved');

  const jobKwC = saveScrapedJob({
    keyword: 'keyword C',
    discovered: [
      {
        channel_id: 'UC_TEST_DUPLICATE_001',
        channel_name: 'Alpha Stream - Alt Name',
        subscriber_count: 45000,
        subscriber_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });
  assert(jobKwC.success === true, 'Keyword C saved');

  // Expected: 1 creator, 3 keyword associations, 3 discovery events
  let stats = getStats();
  const kwAssoc1 = getCreatorKeywords('UC_TEST_DUPLICATE_001');
  const discEvents1 = getDiscoveryEvents({ channelId: 'UC_TEST_DUPLICATE_001' });

  assert(stats.totalCreators === 1, `Expected 1 creator (actual: ${stats.totalCreators})`);
  assert(kwAssoc1.length === 3, `Expected 3 keyword associations (actual: ${kwAssoc1.length})`);
  assert(discEvents1.length === 3, `Expected 3 discovery events (actual: ${discEvents1.length})`);

  // 2. Discover UC_TEST_DUPLICATE_001 again using keyword A
  console.log('2. Discover UC_TEST_DUPLICATE_001 again with keyword A');
  const jobKwARepeat = saveScrapedJob({
    keyword: 'keyword A',
    discovered: [
      {
        channel_id: 'UC_TEST_DUPLICATE_001',
        channel_name: 'Alpha Stream',
        subscriber_count: 45000,
        subscriber_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });
  assert(jobKwARepeat.success === true, 'Keyword A repeated saved');

  stats = getStats();
  const kwAssocAfterRepeat = getCreatorKeywords('UC_TEST_DUPLICATE_001');
  const discEventsAfterRepeat = getDiscoveryEvents({ channelId: 'UC_TEST_DUPLICATE_001' });

  assert(stats.totalCreators === 1, `Expected total creators STILL 1 (actual: ${stats.totalCreators})`);
  assert(kwAssocAfterRepeat.length === 3, `Expected keyword associations STILL 3 (actual: ${kwAssocAfterRepeat.length})`);
  assert(discEventsAfterRepeat.length === 4, `Expected discovery events INCREASED to 4 (actual: ${discEventsAfterRepeat.length})`);

  // 3. Test different channel: UC_TEST_DUPLICATE_002
  console.log('3. Discover different channel UC_TEST_DUPLICATE_002');
  const jobChan2 = saveScrapedJob({
    keyword: 'keyword Z',
    discovered: [
      {
        channel_id: 'UC_TEST_DUPLICATE_002',
        channel_name: 'Beta Stream',
        subscriber_count: 90000,
        subscriber_status: 'VERIFIED',
        business_email: 'beta@stream.com',
        email_status: 'VERIFIED',
        country: 'Canada',
        country_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });
  assert(jobChan2.success === true, 'Second channel saved');

  stats = getStats();
  assert(stats.totalCreators === 2, `Expected total creators = 2 (actual: ${stats.totalCreators})`);

  // =========================================================================
  // PART 23 — REAL-TIME SAVE TEST
  // =========================================================================
  console.log('\n--- PART 23: Real-Time Save Verification ---');
  const countBeforeRealtime = getStats().totalCreators;

  // Step A: Keyword 1 completes -> verify database count immediately
  const rtKw1 = saveScrapedJob({
    keyword: 'realtime keyword 1',
    discovered: [
      {
        channel_id: 'UC_REALTIME_CHAN_001',
        channel_name: 'Realtime Channel 1',
        subscriber_count: 12000,
        subscriber_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });
  assert(rtKw1.success === true, 'Keyword 1 saved');
  const countAfterKw1 = getStats().totalCreators;
  assert(countAfterKw1 === countBeforeRealtime + 1, `Database count updated immediately after Keyword 1 (expected: ${countBeforeRealtime + 1}, actual: ${countAfterKw1})`);

  // Step B: Keyword 2 completes -> verify database count immediately
  const rtKw2 = saveScrapedJob({
    keyword: 'realtime keyword 2',
    discovered: [
      {
        channel_id: 'UC_REALTIME_CHAN_002',
        channel_name: 'Realtime Channel 2',
        subscriber_count: 18000,
        subscriber_status: 'VERIFIED',
        qualified: 1,
      },
    ],
  });
  assert(rtKw2.success === true, 'Keyword 2 saved');
  const countAfterKw2 = getStats().totalCreators;
  assert(countAfterKw2 === countAfterKw1 + 1, `Database count updated immediately after Keyword 2 (expected: ${countAfterKw1 + 1}, actual: ${countAfterKw2})`);

  // =========================================================================
  // PART 24 — RUN SNAPSHOT TEST
  // =========================================================================
  console.log('\n--- PART 24: Per-Scraping-Run Storage Test ---');

  // Test Run 1
  const run1Id = '2026-09-30_12-45-10';
  const run1Csv = getRunCsvPath(run1Id);
  const run1Meta = getRunMetadataPath(run1Id);

  initRun(run1Id, 2);
  assert(fs.existsSync(run1Csv), `Run 1 CSV created: ${run1Csv}`);
  assert(fs.existsSync(run1Meta), `Run 1 metadata created: ${run1Meta}`);

  // Process Job 1 in Run 1
  const job1Items = [
    {
      channelId: 'UC_RUN1_CHAN_001',
      channelName: 'Run 1 Channel A',
      handle: '@run1a',
      channelUrl: 'https://youtube.com/@run1a',
      country: 'United States',
      countryVerified: true,
      countrySource: 'about_page',
      subscriberCount: 30000,
      subscriberCountVerified: true,
      subscriberCountSource: 'header',
      averageViews: 8500,
      averageViewsVerified: true,
      publicBusinessEmail: 'run1a@lead.com',
      emailVerified: true,
      emailSource: 'description',
      emailSourceUrl: 'https://youtube.com/@run1a',
      keyword: 'run keyword 1',
      sampleVideoUrl: 'https://youtube.com/watch?v=vid111111',
      sampleVideoTitle: 'Run 1 Video Title',
    },
  ];

  const job1SaveRes = saveScrapedJob({
    keyword: 'run keyword 1',
    discovered: job1Items,
  });

  // Real-time append to Run 1 CSV
  recordRunResults(run1Id, 'run keyword 1', job1Items, job1SaveRes);

  const run1ContentAfterJob1 = fs.readFileSync(run1Csv, 'utf8').trim().split('\n');
  assert(run1ContentAfterJob1.length === 2, `Run 1 CSV has header + 1 record after Job 1 (actual lines: ${run1ContentAfterJob1.length})`);
  assert(run1ContentAfterJob1[1].includes('UC_RUN1_CHAN_001'), 'Run 1 CSV contains Channel A');
  assert(run1ContentAfterJob1[1].includes('run1a@lead.com'), 'Run 1 CSV contains Email A');

  // Process Job 2 in Run 1
  const job2Items = [
    {
      channelId: 'UC_RUN1_CHAN_002',
      channelName: 'Run 1 Channel B',
      handle: '@run1b',
      channelUrl: 'https://youtube.com/@run1b',
      country: 'United Kingdom',
      countryVerified: true,
      countrySource: 'about_page',
      subscriberCount: 65000,
      subscriberCountVerified: true,
      subscriberCountSource: 'header',
      averageViews: 12000,
      averageViewsVerified: true,
      publicBusinessEmail: 'run1b@lead.co.uk',
      emailVerified: true,
      emailSource: 'description',
      emailSourceUrl: 'https://youtube.com/@run1b',
      keyword: 'run keyword 2',
      sampleVideoUrl: 'https://youtube.com/watch?v=vid222222',
      sampleVideoTitle: 'Run 1 Video 2 Title',
    },
  ];

  const job2SaveRes = saveScrapedJob({
    keyword: 'run keyword 2',
    discovered: job2Items,
  });

  // Real-time append to Run 1 CSV
  recordRunResults(run1Id, 'run keyword 2', job2Items, job2SaveRes);

  const run1ContentAfterJob2 = fs.readFileSync(run1Csv, 'utf8').trim().split('\n');
  assert(run1ContentAfterJob2.length === 3, `Run 1 CSV has header + 2 records after Job 2 (actual lines: ${run1ContentAfterJob2.length})`);
  assert(run1ContentAfterJob2[2].includes('UC_RUN1_CHAN_002'), 'Run 1 CSV contains Channel B');

  // Complete Run 1
  const completedRun1 = completeRun(run1Id, 'COMPLETED');
  assert(completedRun1?.status === 'COMPLETED', 'Run 1 marked as COMPLETED');
  assert(completedRun1?.creators_found === 2, `Run 1 found 2 creators (actual: ${completedRun1?.creators_found})`);
  assert(completedRun1?.emails_found === 2, `Run 1 found 2 emails (actual: ${completedRun1?.emails_found})`);

  // Start Second Run: Run 2
  console.log('\n--- Start Second Run (Run 2) ---');
  const run2Id = '2026-09-30_15-22-41';
  const run2Csv = getRunCsvPath(run2Id);
  const run2Meta = getRunMetadataPath(run2Id);

  initRun(run2Id, 1);
  assert(fs.existsSync(run2Csv), `Run 2 CSV created: ${run2Csv}`);

  const job3Items = [
    {
      channelId: 'UC_RUN2_CHAN_003',
      channelName: 'Run 2 Channel C',
      handle: '@run2c',
      channelUrl: 'https://youtube.com/@run2c',
      country: 'Australia',
      countryVerified: true,
      countrySource: 'about_page',
      subscriberCount: 110000,
      subscriberCountVerified: true,
      subscriberCountSource: 'header',
      averageViews: 35000,
      averageViewsVerified: true,
      publicBusinessEmail: 'run2c@lead.au',
      emailVerified: true,
      emailSource: 'description',
      emailSourceUrl: 'https://youtube.com/@run2c',
      keyword: 'run 2 keyword',
      sampleVideoUrl: 'https://youtube.com/watch?v=vid333333',
      sampleVideoTitle: 'Run 2 Video Title',
    },
  ];

  const job3SaveRes = saveScrapedJob({
    keyword: 'run 2 keyword',
    discovered: job3Items,
  });

  recordRunResults(run2Id, 'run 2 keyword', job3Items, job3SaveRes);
  completeRun(run2Id, 'COMPLETED');

  // Verify Run 2 has its own file
  const run2Content = fs.readFileSync(run2Csv, 'utf8').trim().split('\n');
  assert(run2Content.length === 2, `Run 2 CSV has header + 1 record (actual: ${run2Content.length})`);
  assert(run2Content[1].includes('UC_RUN2_CHAN_003'), 'Run 2 CSV contains Channel C');

  // CRITICAL CHECK: Verify Run 1 CSV remained COMPLETELY UNCHANGED
  const run1ContentCheck = fs.readFileSync(run1Csv, 'utf8').trim().split('\n');
  assert(
    run1ContentCheck.length === 3 && run1ContentCheck.join('\n') === run1ContentAfterJob2.join('\n'),
    'Run 1 CSV remained 100% UNCHANGED when Run 2 was processed'
  );

  // Crash Recovery / Partial Run test
  console.log('\n--- Crash Safety & PARTIAL Run Status ---');
  const run3Id = '2026-09-30_18-00-00';
  initRun(run3Id, 3);
  recordRunResults(run3Id, 'crash kw 1', [
    {
      channelId: 'UC_CRASH_CHAN_001',
      channelName: 'Crash Channel',
      subscriberCount: 25000,
      subscriberCountVerified: true,
      keyword: 'crash kw 1',
    },
  ]);
  // Worker simulates crash / interruption
  const partialRun = completeRun(run3Id, 'PARTIAL');
  assert(partialRun?.status === 'PARTIAL', 'Interrupted run marked as PARTIAL');
  assert(fs.existsSync(getRunCsvPath(run3Id)), 'Partial run CSV preserved on disk (NOT deleted)');

  const allRuns = listRuns();
  assert(allRuns.length >= 3, `listRuns reports all created runs (${allRuns.length} runs found)`);

  // Clean test directory
  closeDatabase();
  try {
    fs.rmSync(testBaseDir, { recursive: true, force: true });
  } catch (_) {}

  console.log('\n=================================================================');
  console.log(`REAL-TIME & RUN STORAGE SUITE COMPLETE: ${passed} PASSED, ${failed} FAILED`);
  console.log('=================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch((err) => {
  console.error('Fatal error during test execution:', err);
  process.exit(1);
});
