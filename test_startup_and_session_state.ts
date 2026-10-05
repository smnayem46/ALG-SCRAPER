import assert from 'assert';

// Test the startup and session state logic against server routes & state
async function runStartupStateTests() {
  console.log('===============================================================');
  console.log('STARTUP AND SESSION STATE VERIFICATION SUITE');
  console.log('===============================================================\n');

  let passed = 0;

  function check(cond: boolean, name: string) {
    if (cond) {
      console.log(`✅ [PASS] ${name}`);
      passed++;
    } else {
      console.error(`❌ [FAIL] ${name}`);
      process.exit(1);
    }
  }

  // 1. Verify that when no discovery is active, graph/stats scopes to current session and returns 0s
  // We simulate the logic directly as implemented in server.ts
  const mockKeywords = [
    { id: 'k1', runId: 'run_old', keyword: 'kw1', status: 'Pending' },
    { id: 'k2', runId: 'run_old', keyword: 'kw2', status: 'Pending' },
    { id: 'k3', runId: 'run_old', keyword: 'kw3', status: 'Pending' },
  ];
  const mockChannels = [
    { channelId: 'c1', runId: 'run_old', keywords: ['kw1'], email: 'c1@test.com' },
    { channelId: 'c2', runId: 'run_old', keywords: ['kw1', 'kw2'], email: null },
  ];
  const mockRuns = [
    { runId: 'run_old', status: 'Completed', startTime: '2026-09-20T10:00:00Z', totalKeywords: 3 },
  ];

  // Logic under test: getGraphStats(runId, activeRun, runsList, keywordsList, channelsMap)
  function getGraphStats(runId: string | undefined, activeRun: any, runsList: any[], keywordsList: any[], channelsList: any[]) {
    if (runId === 'all') {
      const totalKeywords = keywordsList.length;
      let totalHits = 0;
      for (const c of channelsList) totalHits += c.keywords ? c.keywords.length : 1;
      return {
        totalKeywords,
        channelsFound: totalHits,
        uniqueChannels: channelsList.length,
        activeRunId: 'all',
      };
    }
    if (runId && runId !== '') {
      const targetRun = runsList.find((r: any) => r.runId === runId);
      if (targetRun) {
        const runKeywords = keywordsList.filter((k: any) => k.runId === targetRun.runId);
        const runChannels = channelsList.filter((c: any) => c.runId === targetRun.runId);
        let totalHits = 0;
        for (const c of runChannels) totalHits += c.keywords ? c.keywords.length : 1;
        return {
          totalKeywords: runKeywords.length,
          channelsFound: totalHits,
          uniqueChannels: runChannels.length,
          activeRunId: targetRun.runId,
        };
      }
    }
    if (activeRun) {
      const runKeywords = keywordsList.filter((k: any) => k.runId === activeRun.runId);
      const runChannels = channelsList.filter((c: any) => c.runId === activeRun.runId);
      let totalHits = 0;
      for (const c of runChannels) totalHits += c.keywords ? c.keywords.length : 1;
      return {
        totalKeywords: runKeywords.length,
        channelsFound: totalHits,
        uniqueChannels: runChannels.length,
        activeRunId: activeRun.runId,
      };
    }
    return {
      totalKeywords: 0,
      pendingKeywords: 0,
      processingKeywords: 0,
      completedKeywords: 0,
      failedKeywords: 0,
      channelsFound: 0,
      uniqueChannels: 0,
      duplicateChannels: 0,
      emailsFound: 0,
      activeRunId: null,
      activeRun: null,
    };
  }

  // Test A: Startup with NO active run
  const idleStats = getGraphStats(undefined, null, mockRuns, mockKeywords, mockChannels);
  check(idleStats.totalKeywords === 0, 'Idle startup: Total Keywords = 0 (historical 3 ignored)');
  check(idleStats.channelsFound === 0, 'Idle startup: Channels Found = 0');
  check(idleStats.uniqueChannels === 0, 'Idle startup: Unique Channels = 0');
  check(idleStats.activeRunId === null, 'Idle startup: activeRunId is null');

  // Test B: Explicit historical run selection
  const historicalStats = getGraphStats('run_old', null, mockRuns, mockKeywords, mockChannels);
  check(historicalStats.totalKeywords === 3, 'Historical selection: Total Keywords = 3');
  check(historicalStats.channelsFound === 3, 'Historical selection: Channels Found = 3');
  check(historicalStats.uniqueChannels === 2, 'Historical selection: Unique Channels = 2');
  check(historicalStats.activeRunId === 'run_old', 'Historical selection: activeRunId = run_old');

  // Test C: Starting a new discovery session
  const newActiveRun = { runId: 'run_new_001', status: 'Running', startTime: new Date().toISOString() };
  const newKeywords = [
    ...mockKeywords,
    { id: 'k4', runId: 'run_new_001', keyword: 'new1', status: 'Pending' },
  ];
  const activeStats = getGraphStats(undefined, newActiveRun, [...mockRuns, newActiveRun], newKeywords, mockChannels);
  check(activeStats.totalKeywords === 1, 'Active run: Scoped strictly to new run keywords (1, not 4)');
  check(activeStats.channelsFound === 0, 'Active run: Channels starts at 0 for new run');
  check(activeStats.activeRunId === 'run_new_001', 'Active run: activeRunId matches new run');

  // Test D: Timer calculation check
  function computeTimer(status: string, startedAt: string | null, now: number) {
    if (status !== 'RUNNING' || !startedAt) {
      return 0;
    }
    return Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  }

  const nowMs = 1790900000000;
  const idleTimer = computeTimer('IDLE', null, nowMs);
  check(idleTimer === 0, 'Timer when IDLE is strictly 0');

  const stoppedTimer = computeTimer('STOPPED', null, nowMs);
  check(stoppedTimer === 0, 'Timer when STOPPED is strictly 0');

  const runningStartedAt = new Date(nowMs - 45000).toISOString();
  const runningTimer = computeTimer('RUNNING', runningStartedAt, nowMs);
  check(runningTimer === 45, 'Timer when RUNNING calculates actual elapsed runtime (45s)');

  console.log('\n===============================================================');
  console.log(`ALL ${passed} STARTUP & SESSION STATE TESTS PASSED`);
  console.log('===============================================================');
}

runStartupStateTests();
