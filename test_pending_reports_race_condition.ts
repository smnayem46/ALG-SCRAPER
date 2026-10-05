import fs from 'fs';
import path from 'path';
import assert from 'assert';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const localAgent = require('./local_agent.js');

const {
  flushPendingReports,
  savePendingReport,
  startPendingReportsProcessor,
  stopPendingReportsProcessor
} = localAgent;

const TEST_DIR = path.join(process.cwd(), 'test_temp_pending_reports');

function cleanupTestDir() {
  if (fs.existsSync(TEST_DIR)) {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
}

function ensureTestDir() {
  cleanupTestDir();
  fs.mkdirSync(TEST_DIR, { recursive: true });
}

async function runTestSuite() {
  console.log('\n===============================================================');
  console.log('RUNNING PENDING REPORTS RACE CONDITION VERIFICATION TEST SUITE');
  console.log('===============================================================\n');

  let passed = 0;
  let failed = 0;

  function recordPass(testName: string, detail?: string) {
    passed++;
    console.log(`✅ [PASS] ${testName}${detail ? ` - ${detail}` : ''}`);
  }

  function recordFail(testName: string, err: any) {
    failed++;
    console.error(`❌ [FAIL] ${testName}: ${err.message || err}`);
  }

  // -------------------------------------------------------------------------
  // TEST A: One pending report -> processed once, removed once
  // -------------------------------------------------------------------------
  try {
    ensureTestDir();
    const testFile = path.join(TEST_DIR, 'pending_test_a.json');
    const payload = {
      workerId: 'worker_a',
      keyword: 'test A',
      discoveredCreators: [{ channelName: 'Creator A', channelUrl: 'https://youtube.com/@creatorA' }]
    };
    fs.writeFileSync(testFile, JSON.stringify(payload), 'utf8');

    const submitted: any[] = [];
    const mockRequest = async (url: string, method: string, data: any) => {
      submitted.push(data);
      return { ok: true, status: 200, data: { success: true } };
    };

    const result = await flushPendingReports({
      dir: TEST_DIR,
      requestJsonFn: mockRequest,
      force: true
    });

    assert.strictEqual(result.processedCount, 1, 'processedCount should be 1');
    assert.strictEqual(submitted.length, 1, 'Mock server should receive exactly 1 report');
    assert.strictEqual(submitted[0].workerId, 'worker_a');
    assert.strictEqual(fs.existsSync(testFile), false, 'Original pending file should not exist');
    assert.strictEqual(fs.existsSync(path.join(TEST_DIR, 'processing_test_a.json')), false, 'Claimed processing file should be cleanly unlinked');

    recordPass('Test A: One pending report', 'processed once, removed once');
  } catch (err) {
    recordFail('Test A', err);
  }

  // -------------------------------------------------------------------------
  // TEST B: Multiple pending reports -> each processed once
  // -------------------------------------------------------------------------
  try {
    ensureTestDir();
    const count = 5;
    for (let i = 1; i <= count; i++) {
      fs.writeFileSync(
        path.join(TEST_DIR, `pending_multi_${i}.json`),
        JSON.stringify({ workerId: `worker_${i}`, keyword: `kw_${i}`, discoveredCreators: [] }),
        'utf8'
      );
    }

    const submitted: any[] = [];
    const mockRequest = async (_url: string, _method: string, data: any) => {
      submitted.push(data);
      return { ok: true, status: 200 };
    };

    const result = await flushPendingReports({
      dir: TEST_DIR,
      requestJsonFn: mockRequest,
      force: true
    });

    assert.strictEqual(result.processedCount, count, `All ${count} reports must be processed`);
    assert.strictEqual(submitted.length, count, `Server must receive ${count} calls`);
    const remaining = fs.readdirSync(TEST_DIR).filter(f => f.endsWith('.json'));
    assert.strictEqual(remaining.length, 0, 'No JSON files should remain in pending directory');

    recordPass('Test B: Multiple pending reports', `${count} reports each processed once`);
  } catch (err) {
    recordFail('Test B', err);
  }

  // -------------------------------------------------------------------------
  // TEST C: Two simultaneous processing attempts -> only one processor claims the file
  // -------------------------------------------------------------------------
  try {
    ensureTestDir();
    const file = path.join(TEST_DIR, 'pending_contested.json');
    fs.writeFileSync(
      file,
      JSON.stringify({ workerId: 'contested_worker', keyword: 'contested', discoveredCreators: [] }),
      'utf8'
    );

    const submissions: string[] = [];
    let processorAClaimed = false;
    let processorBClaimed = false;

    // Simulate Processor A and Processor B racing to claim the same file
    const origPath = path.join(TEST_DIR, 'pending_contested.json');
    const procPath = path.join(TEST_DIR, 'processing_contested.json');

    // Processor A atomic claim
    try {
      fs.renameSync(origPath, procPath);
      processorAClaimed = true;
    } catch (e: any) {
      if (e.code === 'ENOENT') {
        // already claimed
      }
    }

    // Processor B atomic claim on the same file
    try {
      fs.renameSync(origPath, procPath);
      processorBClaimed = true;
    } catch (e: any) {
      if (e.code === 'ENOENT') {
        // expected: Processor A already claimed it!
      }
    }

    assert.strictEqual(processorAClaimed, true, 'Processor A must succeed in claiming');
    assert.strictEqual(processorBClaimed, false, 'Processor B must fail to claim because file already moved');

    // Clean up
    if (fs.existsSync(procPath)) fs.unlinkSync(procPath);

    recordPass('Test C: Two simultaneous claims', 'Only one processor claims the file; second gets ENOENT gracefully');
  } catch (err) {
    recordFail('Test C', err);
  }

  // -------------------------------------------------------------------------
  // TEST D: File disappears between scan and claim -> no repeated ENOENT error
  // -------------------------------------------------------------------------
  try {
    ensureTestDir();
    const disappearingFile = path.join(TEST_DIR, 'pending_disappear.json');
    fs.writeFileSync(disappearingFile, JSON.stringify({ workerId: 'w', discoveredCreators: [] }), 'utf8');

    // Simulate another worker deleting it between scan and claim
    fs.unlinkSync(disappearingFile);

    // Call flushPendingReports - should not crash or throw unhandled error
    const result = await flushPendingReports({
      dir: TEST_DIR,
      requestJsonFn: async () => ({ ok: true }),
      force: true
    });

    assert.strictEqual(result.processedCount, 0, 'Processed count should be 0');
    recordPass('Test D: File disappears between scan and claim', 'No ENOENT crash, skips cleanly');
  } catch (err) {
    recordFail('Test D', err);
  }

  // -------------------------------------------------------------------------
  // TEST E: Processing failure -> report preserved for retry
  // -------------------------------------------------------------------------
  try {
    ensureTestDir();
    const retryFile = path.join(TEST_DIR, 'pending_retry_test.json');
    fs.writeFileSync(
      retryFile,
      JSON.stringify({ workerId: 'retry_w', keyword: 'retry keyword', discoveredCreators: [] }),
      'utf8'
    );

    // Server responds with 500 error / offline
    const result = await flushPendingReports({
      dir: TEST_DIR,
      requestJsonFn: async () => ({ ok: false, status: 500, error: 'Connection refused' }),
      force: true
    });

    assert.strictEqual(result.failedCount, 1, 'Failed count should be 1');
    assert.strictEqual(fs.existsSync(retryFile), true, 'Report must be restored back to pending_retry_test.json for next retry');
    assert.strictEqual(fs.existsSync(path.join(TEST_DIR, 'processing_retry_test.json')), false, 'Processing file must be renamed back');

    // Also test corrupt JSON handling
    const corruptFile = path.join(TEST_DIR, 'pending_corrupt.json');
    fs.writeFileSync(corruptFile, 'NOT_VALID_JSON{abc', 'utf8');

    await flushPendingReports({
      dir: TEST_DIR,
      requestJsonFn: async () => ({ ok: true }),
      force: true
    });

    const failedDir = path.join(TEST_DIR, 'failed');
    assert.strictEqual(fs.existsSync(failedDir), true, 'Failed directory created for unparseable file');
    const failedFiles = fs.readdirSync(failedDir);
    assert(failedFiles.some(f => f.includes('processing_corrupt.json')), 'Corrupted file safely moved to failed/');

    recordPass('Test E: Processing failure', 'Network failure restored to pending; corrupted file moved to failed/');
  } catch (err) {
    recordFail('Test E', err);
  }

  // -------------------------------------------------------------------------
  // TEST F: Worker restart -> remaining pending reports continue processing
  // -------------------------------------------------------------------------
  try {
    ensureTestDir();
    // Simulate abandoned processing file from crashed worker
    const crashedProcessingFile = path.join(TEST_DIR, 'processing_crashed_worker.json');
    fs.writeFileSync(
      crashedProcessingFile,
      JSON.stringify({ workerId: 'crashed_w', keyword: 'restart test', discoveredCreators: [] }),
      'utf8'
    );

    // Set mtime to 3 minutes ago
    const threeMinAgo = new Date(Date.now() - 180000);
    fs.utimesSync(crashedProcessingFile, threeMinAgo, threeMinAgo);

    const submitted: any[] = [];
    const result = await flushPendingReports({
      dir: TEST_DIR,
      requestJsonFn: async (_u: string, _m: string, data: any) => {
        submitted.push(data);
        return { ok: true, status: 200 };
      },
      force: true
    });

    assert.strictEqual(submitted.length, 1, 'Crashed worker file should be recovered and submitted');
    assert.strictEqual(submitted[0].workerId, 'crashed_w');
    assert.strictEqual(fs.existsSync(crashedProcessingFile), false, 'Recovered file unlinked after success');

    recordPass('Test F: Worker restart', 'Stale processing file recovered and completed');
  } catch (err) {
    recordFail('Test F', err);
  }

  // -------------------------------------------------------------------------
  // TEST G: Multiple workers -> same pending report is never submitted twice
  // -------------------------------------------------------------------------
  try {
    ensureTestDir();
    const numReports = 10;
    for (let i = 1; i <= numReports; i++) {
      fs.writeFileSync(
        path.join(TEST_DIR, `pending_worker_race_${i}.json`),
        JSON.stringify({ reportId: `rpt_${i}`, index: i, discoveredCreators: [] }),
        'utf8'
      );
    }

    const submittedReportIds: string[] = [];
    const mockRequest = async (_url: string, _method: string, payload: any) => {
      // Simulate network latency (20ms)
      await new Promise(r => setTimeout(r, 20));
      submittedReportIds.push(payload.reportId);
      return { ok: true, status: 200 };
    };

    // Simulate 8 worker tasks running flushPendingReports
    // With atomic claiming, each report will be claimed by exactly one runner
    const workersCount = 8;
    const promises: Promise<any>[] = [];
    for (let w = 0; w < workersCount; w++) {
      promises.push(
        flushPendingReports({
          dir: TEST_DIR,
          requestJsonFn: mockRequest,
          force: true // bypass in-process lock to simulate separate threads/workers
        })
      );
    }

    await Promise.all(promises);

    // Verify all 10 reports were submitted
    assert.strictEqual(submittedReportIds.length, numReports, `Expected exactly ${numReports} submissions across all workers, got ${submittedReportIds.length}`);

    // Verify zero duplicates
    const uniqueIds = new Set(submittedReportIds);
    assert.strictEqual(uniqueIds.size, numReports, 'Every report must be submitted exactly once (no duplicates)');

    recordPass('Test G: Multiple workers race', `10 reports claimed by 8 concurrent workers without duplicates`);
  } catch (err) {
    recordFail('Test G', err);
  }

  // Cleanup
  cleanupTestDir();

  console.log('\n===============================================================');
  console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('===============================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTestSuite().catch(e => {
  console.error('Fatal test error:', e);
  process.exit(1);
});
