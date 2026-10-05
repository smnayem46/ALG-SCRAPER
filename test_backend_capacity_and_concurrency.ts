import http from 'http';
import assert from 'assert';

const BASE_URL = 'http://localhost:3000';

function makeRequest(
  path: string,
  method: string = 'GET',
  body: any = null,
  headers: Record<string, string> = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; data: any; durationMs: number }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const url = new URL(path, BASE_URL);
    const postData = body ? JSON.stringify(body) : null;

    const reqHeaders: Record<string, string> = {
      Accept: 'application/json',
      ...headers,
    };
    if (postData) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = String(Buffer.byteLength(postData));
    }

    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers: reqHeaders,
        timeout: 10000,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = JSON.parse(raw);
          } catch (_) {
            parsed = raw;
          }
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            data: parsed,
            durationMs: Date.now() - start,
          });
        });
      }
    );

    req.on('error', (err) => {
      resolve({
        status: 0,
        headers: {},
        data: { error: err.message },
        durationMs: Date.now() - start,
      });
    });

    if (postData) req.write(postData);
    req.end();
  });
}

async function runCapacitySuite() {
  console.log('======================================================');
  console.log('STARTING BACKEND CAPACITY & MULTI-WORKER CONCURRENCY TEST');
  console.log('======================================================\n');

  // Test 1: Capacity & Diagnostics Endpoint
  console.log('--- TEST 1: Backend Capacity Endpoint ---');
  const capRes = await makeRequest('/api/discovery/capacity');
  assert.strictEqual(capRes.status, 200, 'Capacity endpoint must return 200');
  assert.strictEqual(capRes.data.success, true);
  assert.strictEqual(capRes.data.concurrency.maxServerConcurrency, 1500);
  assert.strictEqual(capRes.data.rateLimiting.workerFleet.maxRequests, 600);
  assert.strictEqual(capRes.data.system.keepAliveTimeoutMs, 65000);
  console.log('✅ [PASS] Capacity endpoint reports configured 1500 max concurrency and 600 req/min worker fleet limit');

  // Test 2: Multi-PC Worker Fleet Registration & Concurrent Heartbeats
  console.log('\n--- TEST 2: Multi-PC Worker Fleet Concurrent Heartbeats (32 Workers across 4 PCs) ---');
  const workerCount = 32;
  const heartbeatPromises = [];
  const startT2 = Date.now();

  for (let i = 0; i < workerCount; i++) {
    const pcId = `pc_${i % 4}`;
    const simulatedIp = `192.168.1.${10 + (i % 4)}`;
    const workerId = `fleet_worker_${i + 1}`;

    heartbeatPromises.push(
      makeRequest(
        '/api/discovery/worker-heartbeat',
        'POST',
        {
          workerId,
          hostname: pcId,
          ip: simulatedIp,
          status: 'IDLE',
          state: 'IDLE',
          currentAction: 'Standing by for job dispatcher',
          tasksCompleted: 0,
          channelsDiscovered: 0,
        },
        {
          'X-Worker-Id': workerId,
          'X-Forwarded-For': simulatedIp,
        }
      )
    );
  }

  const heartbeatResults = await Promise.all(heartbeatPromises);
  const durationT2 = Date.now() - startT2;
  const statusCounts: Record<number, number> = {};
  heartbeatResults.forEach((r) => {
    statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
  });

  console.log(`Results for ${workerCount} concurrent heartbeats:`, statusCounts, `in ${durationT2}ms`);
  assert.strictEqual(statusCounts[200], workerCount, `All ${workerCount} workers must succeed with HTTP 200`);
  assert.strictEqual(statusCounts[429] || 0, 0, 'Zero 429 errors during 32-worker concurrent burst');
  console.log(`✅ [PASS] All ${workerCount} multi-PC workers registered simultaneously with 0 rate limit errors`);

  // Test 3: Verify Accurate Worker Pool Count
  console.log('\n--- TEST 3: Worker Pool State Verification ---');
  const workersRes = await makeRequest('/api/discovery/workers');
  assert.strictEqual(workersRes.status, 200);
  assert.strictEqual(workersRes.data.success, true);
  assert(workersRes.data.count >= workerCount, `Expected at least ${workerCount} connected workers`);
  console.log(`✅ [PASS] /api/discovery/workers accurately tracks ${workersRes.data.count} registered workers`);

  // Test 4: Concurrent Job Polling (/api/discovery/next-job)
  console.log('\n--- TEST 4: Concurrent Next-Job Polling (32 Concurrent Workers) ---');
  const jobPromises = [];
  const startT4 = Date.now();

  for (let i = 0; i < workerCount; i++) {
    const workerId = `fleet_worker_${i + 1}`;
    jobPromises.push(
      makeRequest(
        `/api/discovery/next-job?workerId=${workerId}`,
        'GET',
        null,
        {
          'X-Worker-Id': workerId,
        }
      )
    );
  }

  const jobResults = await Promise.all(jobPromises);
  const durationT4 = Date.now() - startT4;
  const jobStatusCounts: Record<number, number> = {};
  jobResults.forEach((r) => {
    jobStatusCounts[r.status] = (jobStatusCounts[r.status] || 0) + 1;
  });

  console.log(`Results for ${workerCount} concurrent next-job polls:`, jobStatusCounts, `in ${durationT4}ms`);
  assert.strictEqual(jobStatusCounts[200], workerCount, `All ${workerCount} next-job requests must return 200`);
  assert.strictEqual(jobStatusCounts[429] || 0, 0, 'Zero 429 errors during next-job polling');
  console.log('✅ [PASS] 32 concurrent next-job requests handled cleanly with zero 429s');

  // Test 5: Consolidated Polling Endpoint (/api/discovery/poll)
  console.log('\n--- TEST 5: Consolidated High-Capacity Dashboard Poll ---');
  const pollRes = await makeRequest('/api/discovery/poll');
  assert.strictEqual(pollRes.status, 200);
  assert.strictEqual(pollRes.data.success, true);
  assert(pollRes.data.stats, 'Poll must return stats');
  assert(Array.isArray(pollRes.data.keywords), 'Poll must return keywords');
  assert(Array.isArray(pollRes.data.workers), 'Poll must return workers');
  assert(Array.isArray(pollRes.data.countryStats), 'Poll must return countryStats');
  assert(pollRes.data.leadSettings, 'Poll must return leadSettings');
  assert(Array.isArray(pollRes.data.logs), 'Poll must return logs');
  console.log('✅ [PASS] /api/discovery/poll returned complete dashboard telemetry in 1 request');

  // Test 6: Rate Limiting Enforcement with 429 & Retry-After
  console.log('\n--- TEST 6: Genuine Rate Limit Enforcement & 429 Header Compliance ---');
  // We simulate an abusive client that fires over 600 requests to trigger genuine rate limiting
  const testAbuserKey = 'abusive_rogue_bot';
  let got429 = false;
  let retryAfterHeader: string | undefined;

  for (let i = 0; i < 620; i++) {
    const res = await makeRequest(
      `/api/discovery/next-job?workerId=${testAbuserKey}`,
      'GET',
      null,
      { 'X-Worker-Id': testAbuserKey }
    );
    if (res.status === 429) {
      got429 = true;
      retryAfterHeader = res.headers['retry-after'] as string;
      assert.strictEqual(res.data.success, false);
      assert(res.data.error.includes('Rate limit exceeded'));
      break;
    }
  }

  assert.strictEqual(got429, true, 'Rogue client exceeding 600 requests must be rate-limited with HTTP 429');
  assert(retryAfterHeader !== undefined, '429 response must provide Retry-After header');
  console.log(`✅ [PASS] Genuine rate limit returned HTTP 429 with Retry-After: ${retryAfterHeader}s and structured JSON`);

  // Test 7: Verify Legitimate Workers Unaffected by Rogue Client Rate Limit
  console.log('\n--- TEST 7: Isolation Verification (Legitimate Workers Still 200) ---');
  const legitWorkerRes = await makeRequest(
    '/api/discovery/next-job?workerId=legitimate_worker_alpha',
    'GET',
    null,
    { 'X-Worker-Id': 'legitimate_worker_alpha' }
  );
  assert.strictEqual(legitWorkerRes.status, 200, 'Legitimate worker must NOT be blocked by rogue client rate limit');
  console.log('✅ [PASS] Legitimate workers maintain full capacity and independent quotas across multiple PCs');

  console.log('\n======================================================');
  console.log('ALL 7 CAPACITY & MULTI-WORKER CONCURRENCY TESTS PASSED!');
  console.log('======================================================');
}

runCapacitySuite().catch((err) => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
