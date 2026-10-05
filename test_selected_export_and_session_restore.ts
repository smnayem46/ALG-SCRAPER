import fs from 'fs';
import path from 'path';
import {
  initRun,
  recordRunResults,
  completeRun,
  restoreRunRecords,
  formatRunId,
  getRunCsvPath,
  listRuns,
} from './src/services/sqlite_leads_db';
import {
  generateCompleteCreatorsCsv,
  COMPLETE_CREATOR_EXPORT_HEADERS,
} from './src/services/completeDatasetExporter';
import type { DiscoveryCreator } from './src/types';

let passed = 0;
let failed = 0;

function assert(cond: boolean, name: string, detail?: string) {
  if (cond) {
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } else {
    console.error(`❌ [FAIL] ${name}${detail ? ` - ${detail}` : ''}`);
    failed++;
  }
}

async function runTests() {
  console.log('\n--- VERIFYING SELECTED EXPORT, REAL-TIME CSV & INSTANT RESTORE ---');

  // Test 1: Run ID format
  const runId = formatRunId();
  assert(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(runId), 'Run ID follows YYYY-MM-DD_HH-mm-ss pattern');

  // Test 2: Real-time run creation & CSV recording
  const testRunId = `test_run_${Date.now()}`;
  initRun(testRunId, 2);
  const csvPath = getRunCsvPath(testRunId);
  assert(fs.existsSync(csvPath), 'Run CSV created synchronously on disk');

  // Record 2 creators in keyword 1
  recordRunResults(testRunId, 'travel vlog Germany', [
    {
      channelId: 'UC_TEST_RUN_001',
      channelName: 'Berlin Explorer',
      channelUrl: 'https://youtube.com/@berlinexplorer',
      country: 'Germany',
      countryVerified: true,
      subscriberCount: 25000,
      subscriberCountVerified: true,
      averageViews: 12000,
      averageViewsVerified: true,
      publicBusinessEmail: 'berlin@explorer.de',
      emailVerified: true,
      sampleVideoTitle: 'Berlin Hidden Gems',
      sampleVideoUrl: 'https://youtube.com/watch?v=berlin123',
    },
    {
      channelId: 'UC_TEST_RUN_002',
      channelName: 'Munich Vlogs',
      channelUrl: 'https://youtube.com/@munichvlogs',
      country: 'Germany',
      countryVerified: true,
      subscriberCount: 45000,
      subscriberCountVerified: true,
      averageViews: 18000,
      averageViewsVerified: true,
      publicBusinessEmail: 'munich@vlogs.de',
      emailVerified: true,
      sampleVideoTitle: 'Munich Oktoberfest 4K',
      sampleVideoUrl: 'https://youtube.com/watch?v=munich456',
    },
  ]);

  const csvLines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
  assert(csvLines.length === 3, 'CSV has 1 header + 2 records after keyword 1 completes (progressive write)');

  // Test 3: Deduplication in the same run
  recordRunResults(testRunId, 'travel vlog Germany', [
    {
      channelId: 'UC_TEST_RUN_001', // Duplicate
      channelName: 'Berlin Explorer',
    },
    {
      channelId: 'UC_TEST_RUN_003', // New
      channelName: 'Hamburg Harbor',
      channelUrl: 'https://youtube.com/@hamburgharbor',
      country: 'Germany',
      subscriberCount: 15000,
    },
  ]);

  const csvLinesAfterDedupe = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
  assert(csvLinesAfterDedupe.length === 4, 'Duplicate channel_id in same run was prevented (3 unique records total)');

  // Test 4: Instant Bulk Restore from Run CSV
  const restored = restoreRunRecords(testRunId);
  assert(restored.length === 3, 'restoreRunRecords bulk-loaded all 3 channels in a single operation');
  assert(restored.some((r) => r.channelId === 'UC_TEST_RUN_001'), 'Restored contains Berlin Explorer');
  assert(restored.some((r) => r.channelId === 'UC_TEST_RUN_002'), 'Restored contains Munich Vlogs');
  assert(restored.some((r) => r.channelId === 'UC_TEST_RUN_003'), 'Restored contains Hamburg Harbor');

  // Test 5: Selected Creators CSV Export
  const sampleCreators: DiscoveryCreator[] = [
    {
      id: 'c1',
      channelId: 'UC_A',
      channelName: 'Alpha Tech',
      channelUrl: 'https://youtube.com/@alphatech',
      country: 'United States',
      countryVerified: true,
      subscriberCount: 150000,
      subscriberCountVerified: true,
      averageViews: 50000,
      averageViewsVerified: true,
      publicBusinessEmail: 'alpha@tech.com',
      emailVerified: true,
      isLead: true,
      leadStatus: 'QUALIFIED',
      opportunityScore: 85,
    } as any,
    {
      id: 'c2',
      channelId: 'UC_B',
      channelName: 'Beta Gaming',
      channelUrl: 'https://youtube.com/@betagaming',
      country: 'Canada',
      countryVerified: true,
      subscriberCount: 80000,
      subscriberCountVerified: true,
      averageViews: 25000,
      averageViewsVerified: true,
      publicBusinessEmail: 'beta@gaming.ca',
      emailVerified: true,
      isLead: true,
      leadStatus: 'QUALIFIED',
      opportunityScore: 75,
    } as any,
    {
      id: 'c3',
      channelId: 'UC_C',
      channelName: 'Gamma Cooking',
      channelUrl: 'https://youtube.com/@gammacooking',
      country: 'France',
      subscriberCount: 5000,
    } as any,
  ];

  // User selects only c1 and c2
  const selectedSubset = [sampleCreators[0], sampleCreators[1]];
  const selectedCsv = generateCompleteCreatorsCsv(selectedSubset);
  const selectedCsvRows = selectedCsv.trim().split('\r\n');
  assert(selectedCsvRows.length === 3, 'Selected CSV has exactly 1 header + 2 selected rows (unselected c3 excluded)');
  assert(selectedCsv.includes('Alpha Tech'), 'Selected CSV includes Alpha Tech');
  assert(selectedCsv.includes('Beta Gaming'), 'Selected CSV includes Beta Gaming');
  assert(!selectedCsv.includes('Gamma Cooking'), 'Selected CSV strictly excludes unselected Gamma Cooking');

  // Clean up test run file
  try {
    fs.unlinkSync(csvPath);
    const metaPath = csvPath.replace('.csv', '_meta.json');
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
  } catch (_) {}

  console.log(`\n========================================\nTEST SUMMARY: ${passed} PASSED, ${failed} FAILED\n========================================`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests();
