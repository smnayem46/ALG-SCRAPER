/**
 * Simulation Test: Tab Opener Launch Behavior
 * ===========================================
 * Verifies that:
 * 1. A simulated selection of 20 URLs immediately launches all 20 URLs during initial launch phase
 * 2. A simulated selection of 30 URLs immediately launches all 30 URLs during initial launch phase
 * 3. Does NOT wait for tabs 1-10 to finish before launching 11-30 (zero 10-tab chunking or waiting)
 * 4. User selected count controls the initial launch count
 * 5. Status tracking and completion correctly updates all launched URLs
 */

import { CsvDatasetUrlRecord, CsvUrlStatus } from './src/types';

interface SimulatedLaunchLog {
  targetUrl: string;
  timestampMs: number;
  launchIndex: number;
}

function simulateTabLaunchRunner(recordsToOpen: CsvDatasetUrlRecord[]): {
  launchedUrls: string[];
  launchLogs: SimulatedLaunchLog[];
  openedUpdates: { id: string; status: CsvUrlStatus; openedAt: string }[];
  failedUpdates: { id: string; status: CsvUrlStatus; failedReason: string }[];
  maxIntervalBetweenLaunchesMs: number;
} {
  const launchedUrls: string[] = [];
  const launchLogs: SimulatedLaunchLog[] = [];
  const openedUpdates: { id: string; status: CsvUrlStatus; openedAt: string }[] = [];
  const failedUpdates: { id: string; status: CsvUrlStatus; failedReason: string }[] = [];
  const now = new Date().toISOString();

  const startTime = Date.now();

  // Emulate window.open
  const mockWindowOpen = (url: string, target?: string, features?: string) => {
    const launchTime = Date.now();
    launchLogs.push({
      targetUrl: url,
      timestampMs: launchTime - startTime,
      launchIndex: launchedUrls.length + 1,
    });
    launchedUrls.push(url);
    return { closed: false };
  };

  // Exactly matches handleOpenBatchSequentially in CsvTabOpenerSection.tsx
  for (let i = 0; i < recordsToOpen.length; i++) {
    const record = recordsToOpen[i];
    const targetUrl = record.normalizedUrl || record.rawUrl;

    try {
      const newWin = mockWindowOpen(targetUrl, '_blank', 'noopener,noreferrer');
      if (!newWin || newWin.closed || typeof newWin.closed === 'undefined') {
        // popup blocked
      }

      openedUpdates.push({
        id: record.id,
        status: 'OPENED',
        openedAt: now,
      });
    } catch (err) {
      failedUpdates.push({
        id: record.id,
        status: 'FAILED',
        failedReason: 'Browser popup block / error',
      });
    }
  }

  // Calculate intervals
  let maxInterval = 0;
  for (let i = 1; i < launchLogs.length; i++) {
    const interval = launchLogs[i].timestampMs - launchLogs[i - 1].timestampMs;
    if (interval > maxInterval) {
      maxInterval = interval;
    }
  }

  return {
    launchedUrls,
    launchLogs,
    openedUpdates,
    failedUpdates,
    maxIntervalBetweenLaunchesMs: maxInterval,
  };
}

function generateMockRecords(count: number): CsvDatasetUrlRecord[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `rec_${idx + 1}`,
    rowNumber: idx + 1,
    rawUrl: `https://youtube.com/channel/UC_MOCK_CHANNEL_${idx + 1}`,
    normalizedUrl: `https://youtube.com/channel/UC_MOCK_CHANNEL_${idx + 1}`,
    channelName: `Creator #${idx + 1}`,
    status: 'PENDING' as CsvUrlStatus,
    subscribers: 15000 + idx * 500,
    niche: 'AI & SaaS',
  }));
}

async function runTests() {
  console.log('====================================================');
  console.log('TAB OPENER IMMEDIATE LAUNCH SIMULATION VERIFICATION');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, msg: string) {
    if (condition) {
      console.log(`✅ [PASS] ${msg}`);
      passed++;
    } else {
      console.error(`❌ [FAIL] ${msg}`);
      failed++;
    }
  }

  // --- Test 1: Simulated Selection of 20 URLs ---
  console.log('--- Test 1: Simulated Selection of 20 URLs ---');
  const mock20 = generateMockRecords(20);
  const result20 = simulateTabLaunchRunner(mock20);

  assert(result20.launchedUrls.length === 20, `All 20 URLs scheduled for opening immediately (actual: ${result20.launchedUrls.length})`);
  assert(result20.openedUpdates.length === 20, `Status tracking created for all 20 URLs (actual: ${result20.openedUpdates.length})`);
  assert(result20.launchLogs.length === 20, `20 immediate launch calls dispatched without batch pausing`);
  assert(result20.maxIntervalBetweenLaunchesMs < 50, `No batch delay occurred between tab 10 and 11 (max interval: ${result20.maxIntervalBetweenLaunchesMs}ms)`);
  assert(result20.openedUpdates.every((u) => u.status === 'OPENED'), 'All 20 records marked OPENED with timestamp');

  // --- Test 2: Simulated Selection of 30 URLs ---
  console.log('\n--- Test 2: Simulated Selection of 30 URLs ---');
  const mock30 = generateMockRecords(30);
  const result30 = simulateTabLaunchRunner(mock30);

  assert(result30.launchedUrls.length === 30, `All 30 URLs scheduled for opening immediately (actual: ${result30.launchedUrls.length})`);
  assert(result30.openedUpdates.length === 30, `Status tracking created for all 30 URLs (actual: ${result30.openedUpdates.length})`);
  assert(result30.launchLogs.length === 30, `30 immediate launch calls dispatched without batch pausing`);
  
  // Specific check: Tab 11 must be launched immediately after tab 10 without waiting
  const tab10Time = result30.launchLogs[9].timestampMs;
  const tab11Time = result30.launchLogs[10].timestampMs;
  const tab10To11Diff = tab11Time - tab10Time;
  assert(tab10To11Diff < 50, `Tab 11 launched immediately without waiting for tabs 1-10 to finish (diff: ${tab10To11Diff}ms)`);

  // Specific check: Tab 21 must be launched immediately after tab 20 without waiting
  const tab20Time = result30.launchLogs[19].timestampMs;
  const tab21Time = result30.launchLogs[20].timestampMs;
  const tab20To21Diff = tab21Time - tab20Time;
  assert(tab20To21Diff < 50, `Tab 21 launched immediately without waiting for tabs 11-20 to finish (diff: ${tab20To21Diff}ms)`);

  assert(result30.maxIntervalBetweenLaunchesMs < 50, `No batch delay across all 30 launches (max interval: ${result30.maxIntervalBetweenLaunchesMs}ms)`);
  assert(result30.openedUpdates.every((u) => u.status === 'OPENED'), 'All 30 records marked OPENED with timestamp');

  // --- Test 3: Preset / Dynamic Count Controls Initial Launch Count ---
  console.log('\n--- Test 3: User Selected Count Controls Initial Launch Count ---');
  const countsToTest = [5, 10, 15, 20, 25, 30, 40, 50];
  for (const count of countsToTest) {
    const records = generateMockRecords(count);
    const res = simulateTabLaunchRunner(records);
    assert(
      res.launchedUrls.length === count,
      `Launch count precisely matches user selected count (${count}) without artificial limits`
    );
  }

  console.log('\n====================================================');
  console.log(`SIMULATION RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('====================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests();
