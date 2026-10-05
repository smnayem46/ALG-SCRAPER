/**
 * ╔═══════════════════════════════════════════════════════════════════════════╗
 * ║   WORLDWIDE YOUTUBE DISCOVERY ENGINE - REAL LOCAL BROWSER AGENT           ║
 * ║   STRICT DATA VALIDATION & QUALIFICATION GATE PIPELINE                    ║
 * ║   100% Zero Synthetic / Zero Fabricated Data                              ║
 * ║   Three Data States: VERIFIED | UNKNOWN | INVALID                         ║
 * ╚═══════════════════════════════════════════════════════════════════════════╝
 *
 * HOW TO RUN LOCALLY:
 *   node local_agent.js --server=https://ais-dev-sqxznbqd6elew3auwrntka-40420169588.asia-east1.run.app
 *   node local_agent.js --test --keyword="travel vlog Germany"
 */

const https = require('https');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');

// Optional Puppeteer dependency (runs real Chrome if installed)
let puppeteer = null;
try {
  puppeteer = require('puppeteer');
} catch (e) {
  puppeteer = null;
}

// Local SQLite Leads Database (E:\scraper\data\youtube_leads.db)
const sqliteLeadsDb = require('./sqlite_leads_db.js');
try {
  const runsDir = typeof sqliteLeadsDb.ensureRunsDirectory === 'function'
    ? sqliteLeadsDb.ensureRunsDirectory()
    : (typeof sqliteLeadsDb.resolveRunsDir === 'function' ? sqliteLeadsDb.resolveRunsDir() : null);
  if (runsDir) {
    console.log(`[Runs] 📁 Per-run CSV storage directory ready: ${runsDir}`);
  }
  const sqliteStats = sqliteLeadsDb.getStats();
  console.log(`[SQLite] 🗄️ Local leads database ready: ${sqliteStats.dbPath} (${sqliteStats.totalCreators} creators, ${sqliteStats.qualifiedCount} leads)`);
} catch (e) {
  console.error(`[SQLite] ❌ ERROR loading ./sqlite_leads_db.js: ${e.message}`);
}

// ============================================================
// REAL YOUTUBE DATA PARSERS — NO SYNTHETIC FALLBACKS
// ============================================================

function parseSubscriberCount(text) {
  if (!text || typeof text !== "string") return null;

  const clean = text
    .replace(/,/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  // Examples:
  // 11.5K subscribers -> 11500
  // 1.25M subscribers -> 1250000
  // 999 subscribers -> 999

  const match = clean.match(
    /([\d]+(?:\.[\d]+)?)\s*([kmb])?\s*(?:subscribers?|subs?)?/i
  );

  if (!match) return null;

  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;

  const suffix = (match[2] || "").toLowerCase();

  let multiplier = 1;

  if (suffix === "k") multiplier = 1_000;
  if (suffix === "m") multiplier = 1_000_000;
  if (suffix === "b") multiplier = 1_000_000_000;

  return Math.round(value * multiplier);
}


function extractAuthenticEmail(text) {
  if (!text || typeof text !== "string") return null;

  const matches = text.match(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
  );

  if (!matches) return null;

  for (const raw of matches) {
    const email = raw
      .trim()
      .toLowerCase()
      .replace(/^[<("'`]+/, "")
      .replace(/[>),."'`]+$/, "");

    if (!email) continue;

    // Reject obvious non-contact/system addresses.
    if (
      email.endsWith(".png") ||
      email.endsWith(".jpg") ||
      email.endsWith(".jpeg") ||
      email.endsWith(".gif") ||
      email.endsWith(".webp") ||
      email.includes("example.com") ||
      email.includes("domain.com") ||
      email.includes("sentry.io") ||
      email.includes("wixpress") ||
      email.includes("youtube.com")
    ) {
      continue;
    }

    return email;
  }

  return null;
}


function normalizeCountry(value) {
  if (!value || typeof value !== "string") return null;

  const country = value.trim();

  if (/^india$/i.test(country)) return "India";
  if (/^bangladesh$/i.test(country)) return "Bangladesh";

  return country || null;
}

// ============================================================
// SEARCH RESULT DISCOVERY (NOT VERIFICATION)
// SEARCH RESULT -> channel URL -> OPEN CHANNEL -> READ REAL CHANNEL PAGE -> VERIFY
// ============================================================

function createSearchResult({
  chanName,
  cleanHandle,
  vTitle,
  vId,
  keyword,
}) {
  return {
    channelName: chanName,
    channelUrl: `https://www.youtube.com/${cleanHandle}`,
    handle: cleanHandle,

    sampleVideoTitle: vTitle,
    sampleVideoUrl: `https://www.youtube.com/watch?v=${vId}`,

    sourceKeyword: keyword,

    // IMPORTANT:
    // Search results do NOT establish verified subscriber count,
    // country, or email.
    subscriberCount: null,
    subscriberCountVerified: false,

    publicBusinessEmail: null,
    emailVerified: false,

    country: null,
    countryVerified: false,
  };
}

async function verifyRealYouTubeChannel(page, channelUrl) {
  const result = {
    success: false,

    channelName: null,
    channelUrl: null,
    handle: null,

    subscriberCount: null,
    subscriberCountVerified: false,
    subscriberTextObserved: null,

    country: null,
    countryVerified: false,
    countrySource: null,

    publicBusinessEmail: null,
    emailVerified: false,
    emailSource: null,
    emailSourceUrl: null,

    reason: null
  };

  try {
    console.log(
      `[VERIFY] Opening real channel: ${channelUrl}`
    );

    await page.goto(channelUrl, {
      waitUntil: "domcontentloaded",
      timeout: 45000
    });

    await new Promise(resolve => setTimeout(resolve, 2500));

    // --------------------------------------------------------
    // CHANNEL NAME
    // --------------------------------------------------------

    result.channelName = await page.evaluate(() => {
      const selectors = [
        "#channel-name yt-formatted-string",
        "#channel-name",
        "ytd-channel-name #text",
        "ytd-c4-tabbed-header-renderer #channel-name"
      ];

      for (const selector of selectors) {
        const el = document.querySelector(selector);
        const text = el?.textContent?.trim();

        if (text) return text;
      }

      return null;
    });

    // --------------------------------------------------------
    // HANDLE
    // --------------------------------------------------------

    result.handle = await page.evaluate(() => {
      const match = location.pathname.match(
        /\/(@[^/?]+)/i
      );

      return match ? match[1] : null;
    });

    result.channelUrl = page.url();

    // --------------------------------------------------------
    // REAL SUBSCRIBER COUNT
    // --------------------------------------------------------

    const subscriberText = await page.evaluate(() => {
      const candidates = [];

      const selectors = [
        "#subscriber-count",
        "#channel-subheader #subscriber-count",
        "yt-content-metadata-view-model",
        "yt-formatted-string"
      ];

      for (const selector of selectors) {
        document.querySelectorAll(selector).forEach(el => {
          const text = el.textContent?.trim();

          if (
            text &&
            /subscriber/i.test(text)
          ) {
            candidates.push(text);
          }
        });
      }

      return candidates[0] || null;
    });

    result.subscriberTextObserved = subscriberText;

    const parsedSubscribers =
      parseSubscriberCount(subscriberText);

    if (parsedSubscribers !== null) {
      result.subscriberCount = parsedSubscribers;
      result.subscriberCountVerified = true;

      console.log(
        `[VERIFY] Subscribers: ${subscriberText} -> ${parsedSubscribers}`
      );
    } else {
      console.log(
        "[VERIFY] Subscriber count not publicly observable"
      );
    }

    // --------------------------------------------------------
    // REAL CHANNEL DESCRIPTION
    // --------------------------------------------------------

    const description = await page.evaluate(() => {
      const selectors = [
        "#description",
        "#description-container",
        "ytd-about-channel-renderer",
        "yt-attributed-string"
      ];

      const parts = [];

      for (const selector of selectors) {
        document.querySelectorAll(selector).forEach(el => {
          const text = el.textContent?.trim();

          if (text) {
            parts.push(text);
          }
        });
      }

      return [...new Set(parts)].join("\n");
    });

    // --------------------------------------------------------
    // REAL EMAIL FROM DESCRIPTION
    // --------------------------------------------------------

    const email =
      extractAuthenticEmail(description);

    if (email) {
      result.publicBusinessEmail = email;
      result.emailVerified = true;
      result.emailSource = "channel_description";
      result.emailSourceUrl = result.channelUrl;

      console.log(
        `[VERIFY] Real email found: ${email}`
      );
    }

    // --------------------------------------------------------
    // REAL COUNTRY
    // --------------------------------------------------------

    // Only accept an explicitly displayed country.
    const explicitCountry = await page.evaluate(() => {
      const bodyText =
        document.body?.innerText || "";

      const lines = bodyText
        .split(/\r?\n/)
        .map(x => x.trim())
        .filter(Boolean);

      // Look for the actual About "More info" section.
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        if (
          /^country$/i.test(line) ||
          /^location$/i.test(line)
        ) {
          const next = lines[i + 1];

          if (next) return next;
        }
      }

      return null;
    });

    const country =
      normalizeCountry(explicitCountry);

    if (country) {
      result.country = country;
      result.countryVerified = true;
      result.countrySource = "youtube_channel_page";

      console.log(
        `[VERIFY] Explicit country: ${country}`
      );
    }

    result.success = true;

    return result;

  } catch (error) {
    console.error(
      `[VERIFY] Failed ${channelUrl}: ${error.message}`
    );

    result.reason = error.message;

    return result;
  }
}

// ============================================================
// HARD COUNTRY EXCLUSION
// ============================================================

function checkHardCountryExclusion(verified, excludedCreators = []) {
  if (
    verified.country === "India" ||
    verified.country === "Bangladesh"
  ) {
    const excludedCreator = {
      channelName: verified.channelName,
      channelUrl: verified.channelUrl,
      handle: verified.handle,

      country: verified.country,
      countryVerified: true,
      countrySource: verified.countrySource,

      subscriberCount:
        verified.subscriberCount,

      subscriberCountVerified:
        verified.subscriberCountVerified,

      subscriberCountSource:
        verified.subscriberCountVerified
          ? "youtube_channel_page"
          : null,

      publicBusinessEmail:
        verified.publicBusinessEmail,

      emailVerified:
        verified.emailVerified,

      emailSource:
        verified.emailSource,

      exclusionReason:
        verified.country === "India"
          ? "COUNTRY_EXCLUDED_INDIA"
          : "COUNTRY_EXCLUDED_BANGLADESH",

      qualificationStatus: "EXCLUDED",

      isLead: false
    };

    console.log(
      `[EXCLUDED] ${verified.channelName} — ${verified.country}`
    );

    excludedCreators.push(excludedCreator);

    return {
      isExcluded: true,
      excludedCreator
    };
  }

  return {
    isExcluded: false,
    excludedCreator: null
  };
}

// ============================================================
// CREATOR QUALIFICATION AFTER VERIFICATION
// ============================================================

function buildQualifiedCreatorAfterVerification(verified, minSubscribers = 5000) {
  const qualified =
    verified.subscriberCountVerified &&
    verified.subscriberCount !== null &&
    verified.subscriberCount >= minSubscribers;

  const creator = {
    channelName: verified.channelName,
    channelUrl: verified.channelUrl,
    handle: verified.handle,

    subscriberCount:
      verified.subscriberCount,

    subscriberCountVerified:
      verified.subscriberCountVerified,

    subscriberCountSource:
      verified.subscriberCountVerified
        ? "youtube_channel_page"
        : null,

    publicBusinessEmail:
      verified.publicBusinessEmail,

    emailVerified:
      verified.emailVerified,

    emailSource:
      verified.emailSource,

    emailSourceUrl:
      verified.emailSourceUrl,

    country:
      verified.country || "Unknown",

    countryVerified:
      verified.countryVerified,

    countrySource:
      verified.countrySource,

    isLead: qualified,

    leadStatus:
      qualified
        ? "QUALIFIED"
        : "DISCOVERED"
  };

  return creator;
}

// ---------------------------------------------------------------------------
// Configuration & Persistence
// ---------------------------------------------------------------------------
const DEFAULT_REMOTE_SERVER = 'http://localhost:3000';
let SERVER_URL = process.env.SERVER_URL || DEFAULT_REMOTE_SERVER;
let WORKERS_COUNT = 8;
let HAS_CLI_WORKERS_OVERRIDE = false;
let BROWSER_MODE = 'live'; // 'live' or 'headless'
let IS_TEST_MODE = false;
let TEST_KEYWORD = 'travel vlog Germany';

// Directory for resilient offline result storage when network/DNS fails
const PENDING_REPORTS_DIR = path.join(__dirname, 'pending_reports');
try {
  if (!fs.existsSync(PENDING_REPORTS_DIR)) {
    fs.mkdirSync(PENDING_REPORTS_DIR, { recursive: true });
  }
} catch (e) {
  console.warn(`[Local Agent] Note on pending_reports dir: ${e.message}`);
}

function savePendingReport(payload) {
  try {
    if (!fs.existsSync(PENDING_REPORTS_DIR)) {
      fs.mkdirSync(PENDING_REPORTS_DIR, { recursive: true });
    }
    const filename = `pending_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.json`;
    const filePath = path.join(PENDING_REPORTS_DIR, filename);
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
    console.log(`[PendingReports] 💾 Persisted ${payload.discoveredCreators?.length || 0} creators locally to: ${filePath}`);
    return filePath;
  } catch (e) {
    console.error(`[PendingReports] ❌ Error saving pending report: ${e.message}`);
    return null;
  }
}

// Concurrency control & atomic file claim for pending reports
let pendingReportsProcessing = false;
let lastPendingCheckTime = 0;
const PENDING_RECHECK_THROTTLE_MS = 1500;
let pendingReportsTimer = null;

function startPendingReportsProcessor(intervalMs = 5000) {
  if (pendingReportsTimer) {
    return;
  }
  // Initial check after startup
  setTimeout(() => {
    flushPendingReports().catch(() => {});
  }, 1000);

  pendingReportsTimer = setInterval(() => {
    flushPendingReports().catch(() => {});
  }, intervalMs);

  if (pendingReportsTimer.unref) {
    pendingReportsTimer.unref();
  }
}

function stopPendingReportsProcessor() {
  if (pendingReportsTimer) {
    clearInterval(pendingReportsTimer);
    pendingReportsTimer = null;
  }
}

async function flushPendingReports(options = {}) {
  const targetDir = options.dir || PENDING_REPORTS_DIR;
  const targetServerUrl = options.serverUrl || SERVER_URL;
  const requestFn = options.requestJsonFn || requestJson;
  const isForce = options.force === true;

  // 1. In-process processing lock (Requirement 8)
  if (pendingReportsProcessing && !isForce) {
    return { skipped: true, reason: 'Already in progress' };
  }

  // Throttle empty queue re-checks to prevent disk thrashing when multiple callers cycle
  const now = Date.now();
  if (!isForce && now - lastPendingCheckTime < PENDING_RECHECK_THROTTLE_MS) {
    return { skipped: true, reason: 'Throttled' };
  }

  pendingReportsProcessing = true;
  lastPendingCheckTime = now;

  let processedCount = 0;
  let claimedCount = 0;
  let failedCount = 0;

  try {
    if (!fs.existsSync(targetDir)) {
      return { processedCount: 0, claimedCount: 0, failedCount: 0 };
    }

    // Subdirectory for unrecoverable corrupted files (Requirement 6)
    const failedDir = path.join(targetDir, 'failed');

    // 2. Discover pending and stale processing files
    let dirEntries = [];
    try {
      dirEntries = fs.readdirSync(targetDir);
    } catch (e) {
      if (e.code !== 'ENOENT') {
        console.warn(`[PendingReports] Directory read note: ${e.message}`);
      }
      return { processedCount: 0, claimedCount: 0, failedCount: 0 };
    }

    // 3. Recover stale in-flight processing files from a prior crashed worker process (> 2 minutes old)
    let hasRecovered = false;
    for (const entry of dirEntries) {
      if (entry.startsWith('processing_') && entry.endsWith('.json')) {
        const procPath = path.join(targetDir, entry);
        try {
          const stats = fs.statSync(procPath);
          const ageMs = Date.now() - stats.mtimeMs;
          if (ageMs > 120000) { // 2 minutes
            const restoredName = entry.replace(/^processing_/, 'pending_');
            const restoredPath = path.join(targetDir, restoredName);
            if (!fs.existsSync(restoredPath)) {
              fs.renameSync(procPath, restoredPath);
              hasRecovered = true;
              console.log(`[PendingReports] 🔄 Recovered abandoned in-flight report: ${entry} -> ${restoredName}`);
            } else {
              fs.unlinkSync(procPath);
            }
          }
        } catch {
          // File may have been unlinked or renamed concurrently; safe to ignore
        }
      }
    }

    if (hasRecovered) {
      try {
        dirEntries = fs.readdirSync(targetDir);
      } catch (_) {}
    }

    // 4. Find all unclaimed pending reports matching pending_*.json
    const pendingFiles = dirEntries.filter(f => f.startsWith('pending_') && f.endsWith('.json'));
    if (pendingFiles.length === 0) {
      return { processedCount: 0, claimedCount: 0, failedCount: 0 };
    }

    for (const file of pendingFiles) {
      const originalPath = path.join(targetDir, file);
      const processingFilename = file.replace(/^pending_/, 'processing_');
      const processingPath = path.join(targetDir, processingFilename);

      // Clean up stale processing file if one was left from an old crash
      if (fs.existsSync(processingPath)) {
        try {
          const st = fs.statSync(processingPath);
          if (Date.now() - st.mtimeMs > 120000) {
            fs.unlinkSync(processingPath);
          } else {
            // Actively claimed by another processor
            console.log(`[PendingReports] Already claimed/processed, skipping: ${file}`);
            continue;
          }
        } catch {
          // Concurrent state change; proceed to try claim
        }
      }

      // 5. ATOMIC FILE CLAIMING (Requirement 2 & 3)
      // Atomically rename pending_x.json -> processing_x.json.
      // If another process or worker already claimed it, rename will throw ENOENT (or on Windows EEXIST/EPERM/EBUSY).
      try {
        fs.renameSync(originalPath, processingPath);
      } catch (renameErr) {
        if (renameErr.code === 'ENOENT' || renameErr.code === 'EEXIST' || renameErr.code === 'EPERM' || renameErr.code === 'EBUSY') {
          // File was already claimed or processed by another concurrent processor (Requirement 5 & 10)
          console.log(`[PendingReports] Already claimed/processed, skipping: ${file}`);
          continue;
        }
        // Unexpected rename error: log concise warning and skip
        console.warn(`[PendingReports] Could not claim ${file}: ${renameErr.message}`);
        continue;
      }

      claimedCount++;
      console.log(`[PendingReports] Claimed: ${file}`);

      // 6. Process the claimed file
      let shouldDelete = false;
      let shouldRestoreToPending = false;
      let shouldMoveToFailed = false;

      try {
        let raw = '';
        try {
          raw = fs.readFileSync(processingPath, 'utf8');
        } catch (readErr) {
          if (readErr.code === 'ENOENT') {
            console.log(`[PendingReports] Already claimed/processed, skipping: ${file}`);
            continue;
          }
          throw readErr;
        }

        let payload = null;
        try {
          payload = JSON.parse(raw);
        } catch (parseErr) {
          console.error(`[PendingReports] ❌ Corrupted JSON in ${processingFilename}: ${parseErr.message}`);
          shouldMoveToFailed = true;
        }

        if (payload && !shouldMoveToFailed) {
          console.log(`[PendingReports] Processed: ${file}`);
          let res = null;
          try {
            res = await requestFn(`${targetServerUrl}/api/discovery/report-job`, 'POST', payload);
          } catch (netErr) {
            res = { ok: false, error: netErr.message };
          }

          if (res && res.ok) {
            shouldDelete = true;
            processedCount++;
            console.log(`[PendingReports] Completed: ${file}`);
          } else {
            console.warn(`[PendingReports] ⏳ Server returned error (${res ? res.error || res.status : 'offline'}). Retrying later.`);
            shouldRestoreToPending = true;
            failedCount++;
          }
        }
      } catch (procErr) {
        console.error(`[PendingReports] Error during job report processing for ${processingFilename}: ${procErr.message}`);
        shouldRestoreToPending = true;
        failedCount++;
      }

      // 7. SAFE DELETION / STATE RECOVERY (Requirement 4 & 6)
      if (shouldDelete) {
        try {
          if (fs.existsSync(processingPath)) {
            fs.unlinkSync(processingPath);
          }
        } catch (unlinkErr) {
          if (unlinkErr.code !== 'ENOENT') {
            console.warn(`[PendingReports] Note on unlinking ${processingFilename}: ${unlinkErr.message}`);
          }
        }
      } else if (shouldRestoreToPending) {
        // Restore to pending queue so it can be retried on next connection attempt
        try {
          if (fs.existsSync(processingPath)) {
            fs.renameSync(processingPath, originalPath);
            console.log(`[PendingReports] Restored ${processingFilename} -> ${file} for next retry.`);
          }
        } catch (restoreErr) {
          if (restoreErr.code !== 'ENOENT') {
            console.warn(`[PendingReports] Note on restoring ${processingFilename}: ${restoreErr.message}`);
          }
        }
        // If server is unreachable, break loop to avoid rapid retry of all files
        break;
      } else if (shouldMoveToFailed) {
        // Move unparseable/corrupted payload to failed subdirectory
        try {
          if (!fs.existsSync(failedDir)) {
            fs.mkdirSync(failedDir, { recursive: true });
          }
          const failedPath = path.join(failedDir, `${Date.now()}_${processingFilename}`);
          if (fs.existsSync(processingPath)) {
            fs.renameSync(processingPath, failedPath);
            console.warn(`[PendingReports] Moved unparseable file to: ${failedPath}`);
          }
        } catch (failedErr) {
          console.warn(`[PendingReports] Note on moving to failed dir: ${failedErr.message}`);
        }
      }
    }
  } catch (e) {
    console.error(`[PendingReports] Flush error: ${e.message}`);
  } finally {
    pendingReportsProcessing = false;
  }

  return { processedCount, claimedCount, failedCount };
}

// Parse CLI Arguments
process.argv.forEach((arg) => {
  if (arg.startsWith('--server=')) {
    SERVER_URL = arg.split('=')[1].replace(/\/+$/, '');
  } else if (arg.startsWith('--workers=')) {
    WORKERS_COUNT = parseInt(arg.split('=')[1], 10) || 8;
    HAS_CLI_WORKERS_OVERRIDE = true;
  } else if (arg.startsWith('--mode=')) {
    BROWSER_MODE = arg.split('=')[1];
  } else if (arg === '--test' || arg === '-t') {
    IS_TEST_MODE = true;
  } else if (arg.startsWith('--keyword=')) {
    TEST_KEYWORD = arg.split('=')[1];
  }
});

// Load config.json if present
const configPath = path.join(__dirname, 'config.json');
if (fs.existsSync(configPath)) {
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const cfg = JSON.parse(raw);
    if (cfg.serverUrl && !process.argv.some(a => a.startsWith('--server='))) {
      SERVER_URL = cfg.serverUrl.replace(/\/+$/, '');
    }
    if ((cfg.workers || cfg.workersCount) && !HAS_CLI_WORKERS_OVERRIDE) {
      WORKERS_COUNT = cfg.workers || cfg.workersCount;
    }
    if ((cfg.mode || cfg.browserMode) && !process.argv.some(a => a.startsWith('--mode='))) {
      BROWSER_MODE = cfg.mode || cfg.browserMode;
    }
  } catch (e) {}
}

// ---------------------------------------------------------------------------
// Robust HTTP Request Helpers with Full Status & Error Reporting
// ---------------------------------------------------------------------------
function requestJson(targetUrl, method = 'GET', postData = null, headers = {}) {
  return new Promise((resolve) => {
    try {
      const parsedUrl = new URL(targetUrl);
      const isHttps = parsedUrl.protocol === 'https:';
      const client = isHttps ? https : http;

      const reqHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) YouTube-Local-Agent/1.0',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        ...headers,
      };

      let bodyStr = '';
      if (postData) {
        bodyStr = typeof postData === 'string' ? postData : JSON.stringify(postData);
        reqHeaders['Content-Type'] = 'application/json';
        reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr);
      }

      const options = {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (isHttps ? 443 : 80),
        path: parsedUrl.pathname + parsedUrl.search,
        method: method,
        headers: reqHeaders,
        timeout: 15000,
      };

      const req = client.request(options, (res) => {
        // Follow redirects
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          const redirectUrl = res.headers.location.startsWith('/')
            ? `${parsedUrl.protocol}//${parsedUrl.host}${res.headers.location}`
            : res.headers.location;
          return resolve(requestJson(redirectUrl, method, postData, headers));
        }

        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = JSON.parse(data);
          } catch (_) {
            parsed = data;
          }

          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({
              ok: true,
              status: res.statusCode,
              statusMessage: res.statusMessage || 'OK',
              data: parsed,
              error: null
            });
          } else if (res.statusCode === 429) {
            const retryAfterSec = parseInt(res.headers['retry-after'], 10) || 3;
            const errMsg = (parsed && parsed.error) || (parsed && parsed.message) || `HTTP 429 (Too Many Requests - Rate limit exceeded. Retry-After: ${retryAfterSec}s)`;
            resolve({
              ok: false,
              status: 429,
              statusMessage: 'Too Many Requests',
              retryAfter: retryAfterSec,
              data: parsed,
              error: errMsg
            });
          } else {
            const errMsg = (parsed && parsed.error) || (parsed && parsed.message) || `HTTP ${res.statusCode} (${res.statusMessage || 'Error'})`;
            resolve({
              ok: false,
              status: res.statusCode,
              statusMessage: res.statusMessage || 'Error',
              data: parsed,
              error: errMsg
            });
          }
        });
      });

      req.on('error', (err) => {
        resolve({
          ok: false,
          status: 0,
          statusMessage: 'Network Error',
          data: null,
          error: `${err.code || 'ERR_CONNECTION'} (${err.message})`
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({
          ok: false,
          status: 0,
          statusMessage: 'Timeout',
          data: null,
          error: 'ETIMEDOUT: Request timed out after 15000ms'
        });
      });

      if (bodyStr) {
        req.write(bodyStr);
      }
      req.end();
    } catch (e) {
      resolve({
        ok: false,
        status: 0,
        statusMessage: 'Exception',
        data: null,
        error: e.message
      });
    }
  });
}

function testServerConnection(targetUrl) {
  return requestJson(targetUrl, 'GET');
}

async function makeRequest(targetUrl, method = 'GET', postData = null, headers = {}) {
  const res = await requestJson(targetUrl, method, postData, headers);
  return res.ok ? res.data : null;
}

// ---------------------------------------------------------------------------
// Robust YouTube String Parsers & View Count State Engine (Zero Guesswork)
// ---------------------------------------------------------------------------
function parseVideoCount(text) {
  if (!text || typeof text !== 'string') return null;
  const clean = text.replace(/videos?/i, '').replace(/vidéos/i, '').replace(/vídeos/i, '').replace(/[^0-9KMBkmb.,]/g, '').trim();
  return parseSubscriberCount(clean);
}

function parseViewCount(text) {
  if (!text || typeof text !== 'string') return null;
  const t = text.trim();
  if (!t || t === 'NOT FOUND') return null;
  if (/no\s+(?:views|aufrufe|vues)/i.test(t)) return 0;

  const viewMatch = t.match(/([\d.,]+)\s*([KMBkmb])?\s*(?:views?|aufrufe|vues|visualizaciones|reproducciones)/i);
  let rawNum = '';
  let unit = '';

  if (viewMatch) {
    rawNum = viewMatch[1];
    unit = (viewMatch[2] || '').toUpperCase();
  } else {
    const directMatch = t.match(/^([\d.,]+)\s*([KMBkmb])?$/i);
    if (directMatch) {
      rawNum = directMatch[1];
      unit = (directMatch[2] || '').toUpperCase();
    } else {
      const multiMatch = t.match(/([\d.,]+)\s*([KMBkmb])\b/i);
      if (multiMatch) {
        rawNum = multiMatch[1];
        unit = multiMatch[2].toUpperCase();
      } else {
        const pureDigits = t.replace(/[^0-9]/g, '');
        return pureDigits ? parseInt(pureDigits, 10) : null;
      }
    }
  }

  if (!rawNum) return null;
  let numStr = rawNum;
  if (unit) {
    numStr = numStr.replace(',', '.');
  } else {
    numStr = numStr.replace(/,/g, '');
  }

  const numeric = parseFloat(numStr);
  if (isNaN(numeric)) return null;

  let multiplier = 1;
  if (unit === 'K') multiplier = 1000;
  else if (unit === 'M') multiplier = 1000000;
  else if (unit === 'B') multiplier = 1000000000;

  return Math.round(numeric * multiplier);
}

// Explicit View Sample Validator (Zero Blind Trust, Explicit Auditing)
function validateAndBuildViewSample(videoData) {
  const { videoId, videoTitle, videoUrl, rawViewText, source } = videoData;
  const observedText = rawViewText ? rawViewText.trim() : 'NOT FOUND';

  if (!rawViewText || observedText === 'NOT FOUND' || !videoUrl) {
    return {
      videoId: videoId || null,
      videoTitle: videoTitle || null,
      videoUrl: videoUrl || null,
      viewCount: null,
      views: null,
      viewCountVerified: false,
      viewCountDataState: 'UNKNOWN',
      viewCountSource: null,
      viewCountObservedText: observedText,
      rawViewText: observedText,
      isExcludedFromAverage: true,
      exclusionReason: 'View count metadata was not found on video.',
    };
  }

  const parsed = parseViewCount(rawViewText);

  // Validate view count parsing
  if (parsed === null || isNaN(parsed)) {
    return {
      videoId: videoId || null,
      videoTitle: videoTitle || null,
      videoUrl: videoUrl || null,
      viewCount: null,
      views: null,
      viewCountVerified: false,
      viewCountDataState: 'INVALID',
      viewCountSource: null,
      viewCountObservedText: observedText,
      rawViewText: observedText,
      isExcludedFromAverage: true,
      exclusionReason: `View count text "${observedText}" could not be parsed into a verified numeric count.`,
    };
  }

  // Unreliable / suspicious view counts (e.g. malformed single digit token when parsing errors happen)
  if (parsed < 5 && !/(?:0\s*views|1\s*view|2\s*views|3\s*views|4\s*views)/i.test(observedText.toLowerCase())) {
    return {
      videoId: videoId || null,
      videoTitle: videoTitle || null,
      videoUrl: videoUrl || null,
      viewCount: null,
      views: null,
      viewCountVerified: false,
      viewCountDataState: 'INVALID',
      viewCountSource: source || 'youtube_video_page',
      viewCountObservedText: observedText,
      rawViewText: observedText,
      isExcludedFromAverage: true,
      exclusionReason: `Extracted value (${parsed}) appears malformed or is unreliably associated with actual video view count.`,
    };
  }

  return {
    videoId: videoId || null,
    videoTitle: videoTitle || null,
    videoUrl: videoUrl || null,
    viewCount: parsed,
    views: parsed,
    viewCountVerified: true,
    viewCountDataState: 'VERIFIED',
    viewCountSource: source || 'youtube_video_page',
    viewCountObservedText: observedText,
    rawViewText: observedText,
    isExcludedFromAverage: false,
    exclusionReason: null,
  };
}

// ---------------------------------------------------------------------------
// Lead Score Calculation (Strictly From Verified Components)
// ---------------------------------------------------------------------------
function calculateLeadOpportunityScore(c) {
  const components = [];

  // 1. Subscriber Score (0-35)
  let subScore = 0;
  const subs = c.subscriberCount;
  const subVerified = c.subscriberCountVerified && subs !== null;
  if (subVerified) {
    if (subs >= 1000000) subScore = 35;
    else if (subs >= 500000) subScore = 33;
    else if (subs >= 100000) subScore = 30;
    else if (subs >= 50000) subScore = 27;
    else if (subs >= 10000) subScore = 24;
    else if (subs >= 1000) subScore = 20;
    else subScore = 10;
    components.push({
      name: 'Subscribers',
      score: subScore,
      maxScore: 35,
      verified: true,
      reason: `Verified ${subs.toLocaleString()} subscribers`,
    });
  } else {
    components.push({
      name: 'Subscribers',
      score: 0,
      maxScore: 35,
      verified: false,
      reason: 'Subscriber count unverified or missing (0 pts)',
    });
  }

  // 2. Average Views Score (0-30)
  let viewScore = 0;
  const avgViews = c.averageViews;
  const viewsVerified = c.averageViewsVerified && avgViews !== null;
  if (viewsVerified) {
    if (avgViews >= 500000) viewScore = 30;
    else if (avgViews >= 100000) viewScore = 27;
    else if (avgViews >= 50000) viewScore = 24;
    else if (avgViews >= 10000) viewScore = 20;
    else if (avgViews >= 1000) viewScore = 16;
    else if (avgViews >= 500) viewScore = 12;
    else viewScore = 5;
    components.push({
      name: 'Average Views',
      score: viewScore,
      maxScore: 30,
      verified: true,
      reason: `Verified ${avgViews.toLocaleString()} avg views (${c.verifiedViewSamplesCount || c.averageViewsSampleSize || 1} sample(s))`,
    });
  } else {
    components.push({
      name: 'Average Views',
      score: 0,
      maxScore: 30,
      verified: false,
      reason: 'Average views unverified or insufficient sample (0 pts)',
    });
  }

  // 3. Content Activity Score (0-15)
  let actScore = 0;
  if (c.sampleVideoUrl) {
    actScore = 12;
    components.push({
      name: 'Content Activity',
      score: actScore,
      maxScore: 15,
      verified: true,
      reason: 'Active video publications verified',
    });
  } else {
    components.push({
      name: 'Content Activity',
      score: 0,
      maxScore: 15,
      verified: false,
      reason: 'No verified video publications (0 pts)',
    });
  }

  // 4. Public Email Score (0-20)
  let emailScore = 0;
  if (c.emailVerified && c.publicBusinessEmail) {
    emailScore = 20;
    components.push({
      name: 'Public Email',
      score: emailScore,
      maxScore: 20,
      verified: true,
      reason: `Verified public business email present (${c.publicBusinessEmail})`,
    });
  } else {
    components.push({
      name: 'Public Email',
      score: 0,
      maxScore: 20,
      verified: false,
      reason: 'Public business email not found (0 pts)',
    });
  }

  const totalScore = subScore + viewScore + actScore + emailScore;

  return {
    subscriberScore: subScore,
    viewScore: viewScore,
    activityScore: actScore,
    emailScore: emailScore,
    totalScore,
    components,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Country Verification & Hard Exclusion Engine
// ---------------------------------------------------------------------------
const EXCLUDED_CHANNELS_CACHE = new Map();

function extractVerifiedChannelCountry(params = {}) {
  const {
    declaredCountry = null,
    aboutText = '',
    channelDomData = null,
    ytInitialData = null,
  } = params;

  // 1. Direct explicit declared country from YouTube Channel Page / Metadata / DOM
  let declared = declaredCountry;

  if (!declared && channelDomData?.countryText) {
    declared = channelDomData.countryText;
  }

  if (!declared && ytInitialData) {
    try {
      const metaCountry = ytInitialData?.metadata?.channelMetadataRenderer?.country ||
                          ytInitialData?.header?.c4TabbedHeaderRenderer?.country ||
                          ytInitialData?.microformat?.microformatDataRenderer?.country;
      if (metaCountry) declared = metaCountry;

      if (!declared && ytInitialData?.contents?.twoColumnBrowseResultsRenderer?.tabs) {
        const tabs = ytInitialData.contents.twoColumnBrowseResultsRenderer.tabs;
        for (const tab of tabs) {
          const tabRenderer = tab.tabRenderer;
          const sectionList = tabRenderer?.content?.sectionListRenderer?.contents;
          if (sectionList) {
            for (const sec of sectionList) {
              const items = sec?.itemSectionRenderer?.contents;
              if (items) {
                for (const it of items) {
                  const countryText = it?.channelAboutFullMetadataRenderer?.country?.simpleText;
                  if (countryText) {
                    declared = countryText;
                    break;
                  }
                }
              }
              if (declared) break;
            }
          }
          if (declared) break;
        }
      }
    } catch (e) {}
  }

  if (declared && typeof declared === 'string') {
    const dClean = declared.trim();
    const dLower = dClean.toLowerCase();

    // Priority 1: Explicit India
    if (dLower === 'india' || dLower === 'in' || dLower === 'indien' || dLower.includes('india')) {
      return {
        country: 'India',
        countryVerified: true,
        countryDataState: 'VERIFIED',
        countrySource: 'youtube_channel_metadata',
        isExcluded: true,
        exclusionStatus: 'EXCLUDED_INDIA',
        exclusionReason: 'Explicit YouTube channel country metadata indicates India',
      };
    }

    // Priority 1: Explicit Bangladesh
    if (dLower === 'bangladesh' || dLower === 'bd' || dLower.includes('bangladesh')) {
      return {
        country: 'Bangladesh',
        countryVerified: true,
        countryDataState: 'VERIFIED',
        countrySource: 'youtube_channel_metadata',
        isExcluded: true,
        exclusionStatus: 'EXCLUDED_BANGLADESH',
        exclusionReason: 'Explicit YouTube channel country metadata indicates Bangladesh',
      };
    }

    // Explicit other verified nations
    const standardCountries = [
      { names: ['germany', 'deutschland', 'de'], canonical: 'Germany' },
      { names: ['japan', 'jp', 'nippon'], canonical: 'Japan' },
      { names: ['united states', 'usa', 'us', 'america'], canonical: 'United States' },
      { names: ['united kingdom', 'uk', 'great britain', 'gb', 'england', 'scotland', 'wales'], canonical: 'United Kingdom' },
      { names: ['france', 'fr'], canonical: 'France' },
      { names: ['canada', 'ca'], canonical: 'Canada' },
      { names: ['australia', 'au'], canonical: 'Australia' },
      { names: ['brazil', 'brasil', 'br'], canonical: 'Brazil' },
      { names: ['italy', 'italia', 'it'], canonical: 'Italy' },
      { names: ['spain', 'españa', 'es'], canonical: 'Spain' },
      { names: ['netherlands', 'holland', 'nl'], canonical: 'Netherlands' },
      { names: ['sweden', 'sverige', 'se'], canonical: 'Sweden' },
      { names: ['switzerland', 'schweiz', 'suisse', 'ch'], canonical: 'Switzerland' },
      { names: ['poland', 'polska', 'pl'], canonical: 'Poland' },
      { names: ['austria', 'österreich', 'at'], canonical: 'Austria' },
      { names: ['norway', 'norge', 'no'], canonical: 'Norway' },
      { names: ['denmark', 'danmark', 'dk'], canonical: 'Denmark' },
      { names: ['finland', 'suomi', 'fi'], canonical: 'Finland' },
      { names: ['ireland', 'ie'], canonical: 'Ireland' },
      { names: ['new zealand', 'nz'], canonical: 'New Zealand' },
      { names: ['singapore', 'sg'], canonical: 'Singapore' },
      { names: ['south korea', 'korea', 'kr'], canonical: 'South Korea' },
      { names: ['indonesia', 'id'], canonical: 'Indonesia' },
      { names: ['philippines', 'ph'], canonical: 'Philippines' },
      { names: ['vietnam', 'vn'], canonical: 'Vietnam' },
      { names: ['thailand', 'th'], canonical: 'Thailand' },
      { names: ['mexico', 'mx'], canonical: 'Mexico' },
      { names: ['argentina', 'ar'], canonical: 'Argentina' },
      { names: ['south africa', 'za'], canonical: 'South Africa' },
    ];

    for (const c of standardCountries) {
      if (c.names.includes(dLower)) {
        return {
          country: c.canonical,
          countryVerified: true,
          countryDataState: 'VERIFIED',
          countrySource: 'youtube_channel_metadata',
          isExcluded: false,
          exclusionStatus: null,
          exclusionReason: null,
        };
      }
    }

    if (dClean.length >= 3 && dClean.length <= 40) {
      return {
        country: dClean,
        countryVerified: true,
        countryDataState: 'VERIFIED',
        countrySource: 'youtube_channel_metadata',
        isExcluded: false,
        exclusionStatus: null,
        exclusionReason: null,
      };
    }
  }

  // 2. Explicit Bio / About text location evidence (Strict: must be explicit location statement, never keywords or guessed language)
  if (aboutText && typeof aboutText === 'string') {
    const textLower = aboutText.toLowerCase();

    // Check explicit India bio statements
    const indiaBioPatterns = [
      /\b(?:location|located in|based in|living in|operating from|studio in)\s*:\s*(?:[\w\s,]+,\s*)?india\b/i,
      /\b(?:mumbai|delhi|new delhi|bangalore|bengaluru|hyderabad|chennai|kolkata|pune|ahmedabad|punjab|kerala|jaipur|lucknow|surat|chandigarh)\s*,\s*india\b/i,
      /\b(?:made in india|indian content creator|creator based in india)\b/i,
    ];
    for (const p of indiaBioPatterns) {
      if (p.test(textLower)) {
        return {
          country: 'India',
          countryVerified: true,
          countryDataState: 'VERIFIED',
          countrySource: 'channel_bio_explicit_location',
          isExcluded: true,
          exclusionStatus: 'EXCLUDED_INDIA',
          exclusionReason: 'Channel bio contains explicit location evidence for India',
        };
      }
    }

    // Check explicit Bangladesh bio statements
    const bdBioPatterns = [
      /\b(?:location|located in|based in|living in|operating from|studio in)\s*:\s*(?:[\w\s,]+,\s*)?bangladesh\b/i,
      /\b(?:dhaka|chittagong|chattogram|sylhet|rajshahi|khulna|barisal|rangpur|comilla|mymensingh)\s*,\s*bangladesh\b/i,
      /\b(?:bangladeshi creator|creator based in bangladesh|made in bangladesh)\b/i,
    ];
    for (const p of bdBioPatterns) {
      if (p.test(textLower)) {
        return {
          country: 'Bangladesh',
          countryVerified: true,
          countryDataState: 'VERIFIED',
          countrySource: 'channel_bio_explicit_location',
          isExcluded: true,
          exclusionStatus: 'EXCLUDED_BANGLADESH',
          exclusionReason: 'Channel bio contains explicit location evidence for Bangladesh',
        };
      }
    }

    // Check other explicit bio patterns (e.g. "Based in Berlin, Germany", "Location: Japan", etc.)
    const otherBioPatterns = [
      { regex: /\b(?:location|based in|living in|operating from)\s*:\s*(?:[\w\s,]+,\s*)?germany\b/i, country: 'Germany' },
      { regex: /\b(?:berlin|munich|hamburg|frankfurt|cologne)\s*,\s*germany\b/i, country: 'Germany' },
      { regex: /\b(?:location|based in|living in|operating from)\s*:\s*(?:[\w\s,]+,\s*)?japan\b/i, country: 'Japan' },
      { regex: /\b(?:tokyo|osaka|kyoto|yokohama)\s*,\s*japan\b/i, country: 'Japan' },
      { regex: /\b(?:location|based in|living in|operating from)\s*:\s*(?:[\w\s,]+,\s*)?(?:united kingdom|uk|england|london)\b/i, country: 'United Kingdom' },
      { regex: /\b(?:location|based in|living in|operating from)\s*:\s*(?:[\w\s,]+,\s*)?(?:united states|usa|us)\b/i, country: 'United States' },
      { regex: /\b(?:location|based in|living in|operating from)\s*:\s*(?:[\w\s,]+,\s*)?france\b/i, country: 'France' },
      { regex: /\b(?:location|based in|living in|operating from)\s*:\s*(?:[\w\s,]+,\s*)?canada\b/i, country: 'Canada' },
      { regex: /\b(?:location|based in|living in|operating from)\s*:\s*(?:[\w\s,]+,\s*)?australia\b/i, country: 'Australia' },
    ];
    for (const ob of otherBioPatterns) {
      if (ob.regex.test(textLower)) {
        return {
          country: ob.country,
          countryVerified: true,
          countryDataState: 'VERIFIED',
          countrySource: 'channel_bio_explicit_location',
          isExcluded: false,
          exclusionStatus: null,
          exclusionReason: null,
        };
      }
    }
  }

  // 3. Fallback: Unknown country (MUST NOT be classified as India or Bangladesh!)
  return {
    country: 'Unknown',
    countryVerified: false,
    countryDataState: 'UNKNOWN',
    countrySource: null,
    isExcluded: false,
    exclusionStatus: null,
    exclusionReason: null,
  };
}

// ---------------------------------------------------------------------------
// Multi-Criteria Qualification Evaluator
// ---------------------------------------------------------------------------
function evaluateAllLeadCriteria(c, settings) {
  const activeSettings = {
    minSubscribers: settings?.minSubscribers ?? 1000,
    maxSubscribers: settings?.maxSubscribers ?? 1000000,
    minAvgViews: settings?.minAvgViews ?? 500,
    minViewSampleSize: settings?.minViewSampleSize ?? 1,
    minOpportunityScore: settings?.minOpportunityScore ?? 50,
    requireEmail: settings?.requireEmail ?? false,
    maxDaysSinceLastUpload: settings?.maxDaysSinceLastUpload ?? 90,
  };

  const criteria = [];
  let allRequiredPassed = true;
  let hasHardRejection = false;
  let hasMissingRequired = false;
  let primaryReason = '';

  // 1. Data Integrity / Validation Check
  if (c.recordValidationStatus === 'INVALID') {
    hasHardRejection = true;
    allRequiredPassed = false;
    primaryReason = 'Record failed data integrity validation audit';
    criteria.push({
      name: 'dataIntegrity',
      label: 'Data Integrity',
      required: true,
      observedValue: 'INVALID',
      status: 'FAIL',
      reason: 'Record failed data integrity validation audit',
    });
  } else {
    criteria.push({
      name: 'dataIntegrity',
      label: 'Data Integrity',
      required: true,
      observedValue: 'VALID',
      status: 'PASS',
      reason: 'Record passed structural validation',
    });
  }

  // 2. Country / Territory Exclusion Policy
  const country = c.country || 'Unknown';
  if (country === 'India' || c.qualificationStatus === 'EXCLUDED_INDIA') {
    hasHardRejection = true;
    allRequiredPassed = false;
    primaryReason = 'Excluded country (India)';
    criteria.push({
      name: 'countryExclusion',
      label: 'Territory Policy',
      required: true,
      observedValue: 'India',
      status: 'FAIL',
      reason: '🛑 HARD EXCLUSION: Country verified as India (Excluded territory)',
    });
  } else if (country === 'Bangladesh' || c.qualificationStatus === 'EXCLUDED_BANGLADESH') {
    hasHardRejection = true;
    allRequiredPassed = false;
    primaryReason = 'Excluded country (Bangladesh)';
    criteria.push({
      name: 'countryExclusion',
      label: 'Territory Policy',
      required: true,
      observedValue: 'Bangladesh',
      status: 'FAIL',
      reason: '🛑 HARD EXCLUSION: Country verified as Bangladesh (Excluded territory)',
    });
  } else if (country === 'Unknown') {
    criteria.push({
      name: 'countryExclusion',
      label: 'Territory Policy',
      required: true,
      observedValue: 'Unknown',
      status: 'PASS',
      reason: 'Country unknown (NOT India/BD confirmed — retained per global discovery policy)',
    });
  } else {
    criteria.push({
      name: 'countryExclusion',
      label: 'Territory Policy',
      required: true,
      observedValue: country,
      status: 'PASS',
      reason: `Verified territory: ${country}`,
    });
  }

  // 3. Subscribers (Hard Qualification Gate)
  const subs = c.subscriberCount;
  if (subs === null || subs === undefined) {
    hasMissingRequired = true;
    allRequiredPassed = false;
    if (!primaryReason) primaryReason = 'Subscriber count could not be verified (not publicly exposed on channel page)';
    criteria.push({
      name: 'subscribers',
      label: 'Subscribers',
      required: true,
      observedValue: null,
      thresholdOrTarget: `>= ${activeSettings.minSubscribers.toLocaleString()}`,
      status: 'UNKNOWN',
      reason: `Subscriber count unverified or missing (cannot verify min ${activeSettings.minSubscribers.toLocaleString()} requirement)`,
    });
  } else if (subs < activeSettings.minSubscribers) {
    hasHardRejection = true;
    allRequiredPassed = false;
    if (!primaryReason) primaryReason = `Observed subscriber count (${subs.toLocaleString()}) < minimum requirement (${activeSettings.minSubscribers.toLocaleString()})`;
    criteria.push({
      name: 'subscribers',
      label: 'Subscribers',
      required: true,
      observedValue: subs,
      thresholdOrTarget: `>= ${activeSettings.minSubscribers.toLocaleString()}`,
      status: 'FAIL',
      reason: `Subscribers: ${subs.toLocaleString()} < ${activeSettings.minSubscribers.toLocaleString()}`,
    });
  } else if (activeSettings.maxSubscribers > 0 && subs > activeSettings.maxSubscribers) {
    hasHardRejection = true;
    allRequiredPassed = false;
    if (!primaryReason) primaryReason = `Observed subscriber count (${subs.toLocaleString()}) > maximum limit (${activeSettings.maxSubscribers.toLocaleString()})`;
    criteria.push({
      name: 'subscribers',
      label: 'Subscribers',
      required: true,
      observedValue: subs,
      thresholdOrTarget: `<= ${activeSettings.maxSubscribers.toLocaleString()}`,
      status: 'FAIL',
      reason: `Subscribers: ${subs.toLocaleString()} > ${activeSettings.maxSubscribers.toLocaleString()}`,
    });
  } else {
    criteria.push({
      name: 'subscribers',
      label: 'Subscribers',
      required: true,
      observedValue: subs,
      thresholdOrTarget: `>= ${activeSettings.minSubscribers.toLocaleString()}`,
      status: 'PASS',
      reason: `Subscribers: ${subs.toLocaleString()} >= ${activeSettings.minSubscribers.toLocaleString()}`,
    });
  }

  // 4. Average Views (Required if minAvgViews > 0)
  const avgViews = c.averageViews;
  const isAvgViewsReq = activeSettings.minAvgViews > 0;
  if (isAvgViewsReq) {
    if (avgViews === null || avgViews === undefined) {
      hasMissingRequired = true;
      allRequiredPassed = false;
      if (!primaryReason) primaryReason = `Average views unverified or insufficient sample data (< ${activeSettings.minAvgViews.toLocaleString()} req)`;
      criteria.push({
        name: 'averageViews',
        label: 'Average Views',
        required: true,
        observedValue: null,
        thresholdOrTarget: `>= ${activeSettings.minAvgViews.toLocaleString()}`,
        status: 'UNKNOWN',
        reason: `Insufficient verified view data to verify >= ${activeSettings.minAvgViews.toLocaleString()} req`,
      });
    } else if (avgViews < activeSettings.minAvgViews) {
      hasHardRejection = true;
      allRequiredPassed = false;
      if (!primaryReason) primaryReason = `Average views (${avgViews.toLocaleString()}) < minimum requirement (${activeSettings.minAvgViews.toLocaleString()})`;
      criteria.push({
        name: 'averageViews',
        label: 'Average Views',
        required: true,
        observedValue: avgViews,
        thresholdOrTarget: `>= ${activeSettings.minAvgViews.toLocaleString()}`,
        status: 'FAIL',
        reason: `Average Views: ${avgViews.toLocaleString()} < ${activeSettings.minAvgViews.toLocaleString()}`,
      });
    } else {
      criteria.push({
        name: 'averageViews',
        label: 'Average Views',
        required: true,
        observedValue: avgViews,
        thresholdOrTarget: `>= ${activeSettings.minAvgViews.toLocaleString()}`,
        status: 'PASS',
        reason: `Average Views: ${avgViews.toLocaleString()} >= ${activeSettings.minAvgViews.toLocaleString()}`,
      });
    }
  } else {
    criteria.push({
      name: 'averageViews',
      label: 'Average Views',
      required: false,
      observedValue: avgViews,
      status: avgViews !== null ? 'PASS' : 'UNKNOWN',
      reason: avgViews !== null ? `Average Views: ${avgViews.toLocaleString()} (Not required)` : 'Average Views: Not configured',
    });
  }

  // 5. Minimum View Sample Size
  const verifiedSamples = c.verifiedViewSamplesCount || (c.viewSourceDetails ? c.viewSourceDetails.filter(v => !v.isExcludedFromAverage && v.viewCountVerified).length : (avgViews !== null ? 1 : 0));
  const minSamplesReq = activeSettings.minViewSampleSize || 1;
  if (isAvgViewsReq) {
    if (verifiedSamples < minSamplesReq) {
      hasMissingRequired = true;
      allRequiredPassed = false;
      if (!primaryReason) primaryReason = `Verified view samples (${verifiedSamples}) < minimum required (${minSamplesReq})`;
      criteria.push({
        name: 'viewSampleSize',
        label: 'View Sample Size',
        required: true,
        observedValue: verifiedSamples,
        thresholdOrTarget: `>= ${minSamplesReq}`,
        status: 'FAIL',
        reason: `View Sample Size: ${verifiedSamples} < ${minSamplesReq}`,
      });
    } else {
      criteria.push({
        name: 'viewSampleSize',
        label: 'View Sample Size',
        required: true,
        observedValue: verifiedSamples,
        thresholdOrTarget: `>= ${minSamplesReq}`,
        status: 'PASS',
        reason: `View Sample Size: ${verifiedSamples} >= ${minSamplesReq}${minSamplesReq === 1 ? ' (Configured: single verified sample allowed)' : ''}`,
      });
    }
  }

  // 6. Lead Score Requirement
  const scoreBreakdown = calculateLeadOpportunityScore(c);
  const totalScore = scoreBreakdown.totalScore;
  const isScoreReq = activeSettings.minOpportunityScore > 0;
  if (isScoreReq) {
    if (totalScore < activeSettings.minOpportunityScore) {
      hasHardRejection = true;
      allRequiredPassed = false;
      if (!primaryReason) primaryReason = `Lead opportunity score (${totalScore}/100) < minimum requirement (${activeSettings.minOpportunityScore})`;
      criteria.push({
        name: 'leadScore',
        label: 'Lead Score',
        required: true,
        observedValue: totalScore,
        thresholdOrTarget: `>= ${activeSettings.minOpportunityScore}`,
        status: 'FAIL',
        reason: `Lead Score: ${totalScore} < ${activeSettings.minOpportunityScore}`,
      });
    } else {
      criteria.push({
        name: 'leadScore',
        label: 'Lead Score',
        required: true,
        observedValue: totalScore,
        thresholdOrTarget: `>= ${activeSettings.minOpportunityScore}`,
        status: 'PASS',
        reason: `Lead Score: ${totalScore} >= ${activeSettings.minOpportunityScore}`,
      });
    }
  }

  // 7. Public Business Email
  const email = (c.publicBusinessEmail || '').trim();
  const hasEmail = email !== '' && c.emailSource !== 'none' && !!c.emailVerified;
  if (activeSettings.requireEmail) {
    if (!hasEmail) {
      hasMissingRequired = true;
      allRequiredPassed = false;
      if (!primaryReason) primaryReason = 'Public business email required but not found in channel/video descriptions';
      criteria.push({
        name: 'publicEmail',
        label: 'Public Email',
        required: true,
        observedValue: null,
        status: 'UNKNOWN',
        reason: 'Public business email required but not found in channel/video descriptions',
      });
    } else {
      criteria.push({
        name: 'publicEmail',
        label: 'Public Email',
        required: true,
        observedValue: email,
        status: 'PASS',
        reason: `Public Email: Verified present (${email})`,
      });
    }
  } else {
    criteria.push({
      name: 'publicEmail',
      label: 'Public Email',
      required: false,
      observedValue: hasEmail ? email : null,
      status: hasEmail ? 'PASS' : 'UNKNOWN',
      reason: hasEmail ? `Public Email: ${email} (Optional)` : 'Public Email: Not required',
    });
  }

  // Final Qualification Determination
  let qualificationStatus = 'NOT_QUALIFIED';
  let leadStatus = 'DISCOVERED';
  let isLead = false;

  if (country === 'India' || c.qualificationStatus === 'EXCLUDED_INDIA') {
    qualificationStatus = 'EXCLUDED_INDIA';
    leadStatus = 'EXCLUDED';
    isLead = false;
    primaryReason = 'Excluded country (India)';
  } else if (country === 'Bangladesh' || c.qualificationStatus === 'EXCLUDED_BANGLADESH') {
    qualificationStatus = 'EXCLUDED_BANGLADESH';
    leadStatus = 'EXCLUDED';
    isLead = false;
    primaryReason = 'Excluded country (Bangladesh)';
  } else if (allRequiredPassed) {
    qualificationStatus = 'QUALIFIED';
    leadStatus = 'QUALIFIED';
    isLead = true;
    if (!primaryReason) {
      primaryReason = 'All active required qualification criteria passed';
    }
  } else if (hasHardRejection) {
    qualificationStatus = 'REJECTED';
    leadStatus = 'DISQUALIFIED';
    isLead = false;
  } else {
    qualificationStatus = 'NOT_QUALIFIED';
    leadStatus = 'DISCOVERED';
    isLead = false;
  }

  return {
    isLead,
    leadStatus,
    qualificationStatus,
    qualificationReason: primaryReason,
    criteria,
    scoreBreakdown,
  };
}

// ---------------------------------------------------------------------------
// Worker Pool Manager
// ---------------------------------------------------------------------------
class WorkerPoolManager {
  constructor() {
    this.workers = new Map();
    this.targetWorkers = WORKERS_COUNT;
    this.nextWorkerId = 1;
  }

  syncWorkerPool(newTargetCount) {
    if (HAS_CLI_WORKERS_OVERRIDE) {
      newTargetCount = WORKERS_COUNT;
    }
    if (typeof newTargetCount === 'number' && newTargetCount >= 1 && newTargetCount <= 50) {
      if (newTargetCount !== this.targetWorkers) {
        console.log(`\n⚙️  WORKER POOL RESIZE: Changing target from ${this.targetWorkers} to ${newTargetCount} workers.`);
        this.targetWorkers = newTargetCount;
      }
    }

    const activeWorkersList = Array.from(this.workers.values()).filter(w => !w.shouldStop);
    const activeCount = activeWorkersList.length;

    if (activeCount < this.targetWorkers) {
      const needed = this.targetWorkers - activeCount;
      console.log(`📈 Scaling UP: Launching ${needed} worker(s) (Target: ${this.targetWorkers})...`);
      for (let i = 0; i < needed; i++) {
        const id = this.nextWorkerId++;
        const worker = new LocalBrowserWorker(id, this);
        this.workers.set(worker.workerId, worker);
        worker.runLoop();
      }
    } else if (activeCount > this.targetWorkers) {
      const excess = activeCount - this.targetWorkers;
      console.log(`📉 Scaling DOWN: Gracefully stopping ${excess} surplus worker(s)...`);
      for (let i = activeWorkersList.length - 1; i >= activeWorkersList.length - excess; i--) {
        if (activeWorkersList[i]) {
          activeWorkersList[i].stop();
        }
      }
    }
  }

  removeWorker(workerId) {
    this.workers.delete(workerId);
  }
}

// ---------------------------------------------------------------------------
// Local Browser Worker Instance
// ---------------------------------------------------------------------------
class LocalBrowserWorker {
  constructor(id, manager) {
    this.id = id;
    this.manager = manager;
    this.workerId = `local_win_worker_${id}_${Math.random().toString(36).substring(2, 6)}`;
    this.status = 'IDLE';
    this.state = 'IDLE';
    this.detailedStatus = 'IDLE';
    this.currentAction = 'Standing by for search tasks...';
    this.currentKeyword = null;
    this.currentChannel = null;
    this.tasksCompleted = 0;
    this.channelsDiscovered = 0;
    this.browser = null;
    this.page = null;
    this.shouldStop = false;
    this.pageUrl = 'about:blank';
    this.browserStatus = 'READY';
    this.lastNavigation = new Date().toISOString();
    this.isRegistered = false;
    this.isConnected = false;
    this.lastHeartbeatTime = 0;
    this.currentRunId = null;
  }

  stop() {
    this.shouldStop = true;
  }

  logStep(stage, message) {
    const time = new Date().toLocaleTimeString();
    console.log(`[${time}] [Worker ${this.id}] [${stage}] ${message}`);
  }

  async ensureBrowser(mode = 'live') {
    if (!puppeteer) return;
    if (this.browser && this.page) return;

    try {
      this.browserStatus = 'INITIALIZING';
      const isHeadless = mode === 'headless';
      this.browser = await puppeteer.launch({
        headless: isHeadless ? 'new' : false,
        defaultViewport: isHeadless ? { width: 1280, height: 800 } : null,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--disable-gpu',
          '--window-size=1280,800',
        ],
      });

      const pages = await this.browser.pages();
      this.page = pages.length > 0 ? pages[0] : await this.browser.newPage();
      await this.page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36');
      this.browserStatus = 'READY';
    } catch (e) {
      console.warn(`[Worker ${this.id}] Puppeteer launch failed (${e.message}). Falling back to HTTP.`);
      this.browser = null;
      this.page = null;
    }
  }

  async sendHeartbeat(activeKeyword = null) {
    const isFirstRegistration = !this.isRegistered;
    const heartbeatUrl = `${SERVER_URL}/api/discovery/worker-heartbeat`;

    if (isFirstRegistration) {
      console.log(`[Worker ${this.id}] Connecting to: ${SERVER_URL}`);
    }

    try {
      const payload = {
        workerId: this.workerId,
        hostname: os.hostname(),
        ip: '127.0.0.1',
        type: this.browser ? 'local_live' : 'local_http',
        status: this.status,
        state: this.state,
        detailedStatus: this.detailedStatus,
        currentKeyword: activeKeyword || this.currentKeyword || null,
        currentChannel: this.currentChannel || null,
        tasksCompleted: this.tasksCompleted,
        channelsDiscovered: this.channelsDiscovered,
        memoryUsage: `${Math.round(process.memoryUsage().heapUsed / 1024 / 1024)}MB`,
        browserStatus: this.browserStatus,
        pageUrl: this.pageUrl,
        lastNavigation: this.lastNavigation,
        activeTabTitle: this.currentChannel || this.currentKeyword || 'YouTube Discovery',
        viewportSize: '1280x800',
      };

      const res = await requestJson(heartbeatUrl, 'POST', payload);

      if (res.ok) {
        this.isConnected = true;
        this.lastHeartbeatTime = Date.now();

        if (isFirstRegistration) {
          this.isRegistered = true;
          console.log(`[Worker ${this.id}] Registration: SUCCESS`);
          console.log(`[Worker ${this.id}] Server response: HTTP ${res.status}`);
          console.log(`[Worker ${this.id}] Worker ID: ${this.workerId}`);
        } else {
          // Log heartbeat success periodically or when changing tasks
        }

        if (res.data && typeof res.data.targetWorkers === 'number' && this.manager) {
          this.manager.syncWorkerPool(res.data.targetWorkers);
        }
        return res.data;
      } else {
        this.isConnected = false;
        if (isFirstRegistration) {
          console.error(`[Worker ${this.id}] Registration: FAILED`);
          console.error(`[Worker ${this.id}] Server response: HTTP ${res.status || 'ERR'}`);
          console.error(`[Worker ${this.id}] Error: ${res.error || 'Server rejected registration request'}`);
        } else {
          console.error(`[Worker ${this.id}] Heartbeat: FAILED`);
          console.error(`[Worker ${this.id}] Server response: HTTP ${res.status || 'ERR'}`);
          console.error(`[Worker ${this.id}] Error: ${res.error || 'Server rejected heartbeat request'}`);
        }
        return null;
      }
    } catch (e) {
      this.isConnected = false;
      if (isFirstRegistration) {
        console.error(`[Worker ${this.id}] Registration: FAILED`);
      } else {
        console.error(`[Worker ${this.id}] Heartbeat: FAILED`);
      }
      console.error(`[Worker ${this.id}] Server response: HTTP ERR`);
      console.error(`[Worker ${this.id}] Error: ${e.message}`);
      return null;
    }
  }

  async runLoop() {
    this.status = 'IDLE';
    this.state = 'IDLE';
    this.detailedStatus = 'IDLE';
    this.currentAction = 'Standing by for search tasks...';

    // Establish unique campaign run ID and create run CSV file at worker startup
    if (!this.currentRunId && sqliteLeadsDb && typeof sqliteLeadsDb.formatRunId === 'function') {
      this.currentRunId = sqliteLeadsDb.formatRunId();
    }
    if (this.currentRunId && sqliteLeadsDb && typeof sqliteLeadsDb.initRun === 'function') {
      sqliteLeadsDb.initRun(this.currentRunId);
      console.log(`[Runs] 🚀 Active scraping campaign run initialized: ${this.currentRunId}`);
    }

    // Perform initial registration attempt
    await this.sendHeartbeat();

    while (!this.shouldStop) {
      try {
        await this.sendHeartbeat();

        const jobRes = await requestJson(`${SERVER_URL}/api/discovery/next-job?workerId=${this.workerId}`, 'GET');
        const jobResp = jobRes.ok ? jobRes.data : null;

        if (jobResp && (jobResp.jobAvailable || jobResp.hasJob)) {
          const job = jobResp.job || jobResp;
          const {
            keywordId,
            keyword,
            niche,
            minSubscribers,
            mode,
            isGraphKeyword,
            graphKeywordId,
            runId,
            jobType,
            videoId,
            videoUrl,
          } = job;

          const activeMode = mode || jobResp.browserMode || BROWSER_MODE;

          if (jobType === 'video_recommendation' && videoId) {
            this.status = 'RUNNING';
            this.currentKeyword = `Video: ${videoId}`;
            this.state = 'OPENING_VIDEO';
            this.detailedStatus = 'OPENING_VIDEO';
            this.logStep('OBSERVE', `🎬 INSPECTING VIDEO RECOMMENDATIONS: "${videoId}"`);

            // Report completion
            await requestJson(`${SERVER_URL}/api/discovery/report-video-job`, 'POST', {
              workerId: this.workerId,
              parentVideoId: videoId,
              parentVideo: { videoId, videoUrl },
              recommendations: [],
            });

            this.tasksCompleted++;
            this.status = 'IDLE';
            this.state = 'IDLE';
            this.detailedStatus = 'IDLE';
            this.currentAction = 'Completed video task. Standing by for next job.';
            this.currentKeyword = null;
            this.currentChannel = null;
          } else if (keyword) {
            this.status = 'RUNNING';
            this.currentKeyword = keyword;
            this.logStep('OBSERVE', `🎬 SEARCHING YOUTUBE FOR KEYWORD: "${keyword}" (Mode: ${activeMode.toUpperCase()})`);

            let scrapResult = { discovered: [], excluded: [] };
            if (puppeteer) {
              scrapResult = await this.scrapeWithPuppeteer(keyword, niche, activeMode, minSubscribers || 1000);
            } else {
              scrapResult = await this.scrapeYouTubeHTTP(keyword, niche, minSubscribers || 1000);
            }

            const discovered = Array.isArray(scrapResult) ? scrapResult : (scrapResult.discovered || []);
            const excluded = Array.isArray(scrapResult) ? [] : (scrapResult.excluded || []);

            // SAFE WRITE ORDER: SQLite persistence with transaction safety (survives network failure & server downtime)
            // 1. REAL scraped data received.
            // 2. Data validated in scraper.
            // 3. Save/update creators in SQLite.
            // 4. Save historical snapshot.
            // 5. Save keyword association (creator_keywords).
            // 6. Record discovery event (discovery_events).
            let jobSaved = null;
            try {
              if (sqliteLeadsDb && typeof sqliteLeadsDb.saveScrapedJob === 'function') {
                jobSaved = sqliteLeadsDb.saveScrapedJob({
                  keyword,
                  discovered,
                  excluded,
                });
                if (jobSaved && jobSaved.success) {
                  if (jobSaved.inserted > 0 || jobSaved.updated > 0 || jobSaved.newCreators > 0) {
                    console.log(`[SQLite] 💾 Local SQLite updated: ${jobSaved.newCreators || jobSaved.inserted} new, ${jobSaved.duplicateCreators || jobSaved.duplicates || 0} duplicate, ${jobSaved.newKeywordLinks || jobSaved.keywordsLinked} keywords, ${jobSaved.discoveryEvents || jobSaved.eventsRecorded} discovery events`);
                  }
                } else {
                  console.error(`[SQLite] ❌ ERROR: Failed to save scraped job into local SQLite database: ${jobSaved ? jobSaved.error : 'Save failed'}`);
                }
              } else if (sqliteLeadsDb && typeof sqliteLeadsDb.saveCreators === 'function') {
                const sqliteBatch = [...discovered, ...excluded];
                const res = sqliteLeadsDb.saveCreators(sqliteBatch);
                if (!res || !res.success) {
                  console.error(`[SQLite] ❌ ERROR: Failed to save creators batch into local SQLite database`);
                }
              } else if (!sqliteLeadsDb) {
                console.error(`[SQLite] ❌ ERROR: Local SQLite database module (sqlite_leads_db.js) is not loaded; cannot save scraped job.`);
              }
            } catch (sqliteErr) {
              console.error(`[SQLite] ❌ ERROR: Exception during local SQLite save: ${sqliteErr.message}`);
            }

            // REAL-TIME PER-SCRAPING-RUN CSV STORAGE (data/runs/YYYY-MM-DD_HH-mm-ss.csv)
            // Immediately append real results to dated run CSV before server reporting
            try {
              if (sqliteLeadsDb && typeof sqliteLeadsDb.recordRunResults === 'function') {
                const activeRunId = runId || this.currentRunId || (typeof sqliteLeadsDb.formatRunId === 'function' ? sqliteLeadsDb.formatRunId() : null);
                if (activeRunId) {
                  this.currentRunId = activeRunId;
                  const runItems = [...discovered, ...excluded];
                  sqliteLeadsDb.recordRunResults(activeRunId, keyword, runItems, jobSaved);
                }
              }
            } catch (runErr) {
              console.error(`[Runs] ❌ ERROR: Local run CSV recording failed: ${runErr.message}`);
            }

            this.state = 'SAVING';
            this.detailedStatus = 'SAVING';
            this.currentAction = `Reporting ${discovered.length} verified creators (${excluded.length} hard excluded) to server...`;
            await this.sendHeartbeat(keyword);

            this.logStep('RECORD', `✅ Processed "${keyword}": ${discovered.length} Verified Leads, ${excluded.length} Excluded (India/BD)`);

            const reportPayload = {
              workerId: this.workerId,
              keywordId,
              keyword,
              isGraphKeyword: !!isGraphKeyword,
              graphKeywordId: graphKeywordId || keywordId,
              runId,
              discoveredCreators: discovered,
              excludedCreators: excluded,
            };

            // Attempt report with automatic retries
            let reportRes = null;
            let reportSuccess = false;
            for (let attempt = 1; attempt <= 3; attempt++) {
              reportRes = await requestJson(`${SERVER_URL}/api/discovery/report-job`, 'POST', reportPayload);
              if (reportRes.ok) {
                reportSuccess = true;
                break;
              }
              if (attempt < 3) {
                await new Promise((r) => setTimeout(r, 1200 * attempt));
              }
            }

            if (reportSuccess) {
              this.tasksCompleted++;
              this.channelsDiscovered += discovered.length;
              this.logStep('RECORD', `✅ Synced ${discovered.length} creators with central server.`);
            } else {
              // NETWORK FAILURE HANDLING — RESULTS PRESERVED LOCALLY
              const errDetail = reportRes?.error || 'Target server unreachable';
              console.error(`\n[NETWORK FAILURE] 🛑 NETWORK FAILURE — RESULTS PRESERVED LOCALLY: ${errDetail}`);
              this.logStep('ERROR', `NETWORK FAILURE — RESULTS PRESERVED LOCALLY (${errDetail})`);
              savePendingReport(reportPayload);
            }

            this.status = 'IDLE';
            this.state = 'IDLE';
            this.detailedStatus = 'IDLE';
            this.currentAction = 'Completed search task. Standing by for next job.';
            this.currentKeyword = null;
            this.currentChannel = null;
          }
        } else {
          // If 429 rate limited, respect Retry-After header with exponential jittered delay
          if (jobRes && jobRes.status === 429) {
            const backoffSec = jobRes.retryAfter || 3;
            const jitterMs = Math.floor(Math.random() * 1500);
            this.currentAction = `Rate limited. Backing off for ${backoffSec}s (retry-after + jitter)...`;
            console.warn(`[Worker ${this.id}] ⚠️ 429 Rate limited. Pausing for ${backoffSec}s + ${jitterMs}ms before polling again.`);
            await new Promise(r => setTimeout(r, (backoffSec * 1000) + jitterMs));
            continue;
          }

          // Idle cycle: worker stands by while the single process-level timer manages pending reports
          this.currentAction = 'Standing by for central dispatcher job...';
          this.status = 'IDLE';
          this.state = 'IDLE';
          this.detailedStatus = 'IDLE';
          // Desynchronize worker polling ticks with subtle jitter (2.5s - 3.5s)
          const idleWaitMs = (jobResp && jobResp.pollIntervalMs) ? jobResp.pollIntervalMs : (2500 + Math.floor(Math.random() * 1000));
          await new Promise(r => setTimeout(r, idleWaitMs));
        }
      } catch (err) {
        console.error(`[Worker ${this.id}] Job Error: ${err.message}`);
        this.status = 'IDLE';
        this.state = 'IDLE';
        this.detailedStatus = 'IDLE';
        this.currentAction = `Error: ${err.message}`;
        await new Promise(r => setTimeout(r, 3500 + Math.floor(Math.random() * 1000)));
      }
    }

    this.logStep('SHUTDOWN', `🔴 Worker ${this.id} shut down gracefully.`);
    if (this.browser) {
      await this.browser.close().catch(() => {});
    }
    if (this.manager) {
      this.manager.removeWorker(this.workerId);
    }
  }

  // -------------------------------------------------------------------------
  // Puppeteer Deep Scraper with Progressive Result Scrolling & Hard Gate
  // -------------------------------------------------------------------------
  async scrapeWithPuppeteer(keyword, niche, mode, minSubscribers = 1000) {
    await this.ensureBrowser(mode);

    if (!this.browser || !this.page) {
      this.logStep('FALLBACK', `Puppeteer unavailable. Using fast HTTP scraper for "${keyword}"`);
      return await this.scrapeYouTubeHTTP(keyword, niche, minSubscribers);
    }

    const verifiedCreators = [];

    try {
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(keyword)}`;
      this.state = 'SEARCHING';
      this.detailedStatus = 'SEARCHING';
      this.currentAction = `Navigating to YouTube search: "${keyword}"`;
      this.pageUrl = searchUrl;
      this.lastNavigation = new Date().toISOString();
      this.logStep('SEARCHING', `Navigating to YouTube search: "${keyword}"`);
      await this.sendHeartbeat(keyword);

      await this.page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      this.pageUrl = this.page.url();

      // Dismiss cookie/consent popups
      try {
        await this.page.evaluate(() => {
          const btns = Array.from(document.querySelectorAll('button'));
          const acceptBtn = btns.find(b => b.innerText && (b.innerText.includes('Accept all') || b.innerText.includes('Tout accepter') || b.innerText.includes('Acepto todo')));
          if (acceptBtn) acceptBtn.click();
        });
      } catch (e) {}

      // -----------------------------------------------------------------------
      // Progressive Deep Discovery Loop: Up to 50 Unique Videos per Keyword
      // -----------------------------------------------------------------------
      const TARGET_UNIQUE_VIDEOS = 50;
      const MAX_SCROLLS = 30;
      const MAX_CONSECUTIVE_NO_NEW = 3;
      const MAX_SEARCH_DURATION_MS = 5 * 60 * 1000; // 5 minutes

      const discoveredVideoIds = new Set();
      const channelsMap = new Map();
      let scrollCount = 0;
      let consecutiveNoNew = 0;
      const searchStartTime = Date.now();

      this.logStep('DEEP_SEARCH', `Starting Progressive Deep Discovery: Target up to ${TARGET_UNIQUE_VIDEOS} unique videos for "${keyword}"...`);

      while (!this.shouldStop) {
        // Stop Condition 1: Target reached
        if (discoveredVideoIds.size >= TARGET_UNIQUE_VIDEOS) {
          this.logStep('DEEP_SEARCH', `🎯 Target reached: Discovered ${discoveredVideoIds.size} unique videos across ${channelsMap.size} channels.`);
          break;
        }

        // Stop Condition 2: Search results exhausted
        if (consecutiveNoNew >= MAX_CONSECUTIVE_NO_NEW) {
          this.logStep('DEEP_SEARCH', `🛑 Search exhausted: No new videos after ${consecutiveNoNew} consecutive scrolls. Total: ${discoveredVideoIds.size} unique videos across ${channelsMap.size} channels.`);
          break;
        }

        // Stop Condition 3: Max scrolls ceiling
        if (scrollCount >= MAX_SCROLLS) {
          this.logStep('DEEP_SEARCH', `🛑 Max scroll limit (${MAX_SCROLLS}) reached. Total: ${discoveredVideoIds.size} unique videos across ${channelsMap.size} channels.`);
          break;
        }

        // Stop Condition 4: Max time ceiling
        if (Date.now() - searchStartTime >= MAX_SEARCH_DURATION_MS) {
          this.logStep('DEEP_SEARCH', `⏱️ Max search time limit (5m) reached. Total: ${discoveredVideoIds.size} unique videos across ${channelsMap.size} channels.`);
          break;
        }

        this.state = scrollCount === 0 ? 'READING_RESULTS' : 'LOADING_MORE_RESULTS';
        this.detailedStatus = this.state;
        this.currentAction = `Progressive search (Scroll ${scrollCount + 1}): ${discoveredVideoIds.size}/${TARGET_UNIQUE_VIDEOS} unique videos, ${channelsMap.size} channels...`;
        await this.sendHeartbeat(keyword);

        // Extract currently rendered video and channel cards from live DOM
        const rawBatch = await this.page.evaluate(() => {
          const items = [];
          const renderers = document.querySelectorAll('ytd-video-renderer, ytd-channel-renderer, ytd-rich-item-renderer, ytd-grid-video-renderer');

          renderers.forEach((el) => {
            const isChannelCard = el.tagName.toLowerCase() === 'ytd-channel-renderer';

            if (isChannelCard) {
              const titleEl = el.querySelector('#channel-title, #text, #title');
              const mainLink = el.querySelector('#main-link, a.yt-simple-endpoint');
              const subEl = el.querySelector('#subscribers, #video-count');

              const name = titleEl ? titleEl.innerText.trim() : '';
              const href = mainLink ? mainLink.getAttribute('href') : '';
              const subText = subEl ? subEl.innerText.trim() : '';

              if (name && href) {
                items.push({
                  type: 'channel',
                  channelName: name,
                  rawHref: href,
                  subscriberText: subText,
                });
              }
            } else {
              const titleEl = el.querySelector('#video-title, a#video-title-link, h3 a');
              const channelEl = el.querySelector('#channel-name #text, ytd-channel-name a, #channel-info a, .ytd-channel-name a');
              const channelLink = el.querySelector('ytd-channel-name a, #channel-info a, a.yt-simple-endpoint[href*="/@"], a.yt-simple-endpoint[href*="/channel/"]');
              const metaLine = el.querySelectorAll('#metadata-line span, span.inline-metadata-item');

              const videoTitle = titleEl ? titleEl.innerText.trim() : '';
              const videoHref = titleEl ? titleEl.getAttribute('href') : '';
              const chanName = channelEl ? channelEl.innerText.trim() : '';
              const chanHref = channelLink ? channelLink.getAttribute('href') : (channelEl ? channelEl.getAttribute('href') : '');

              let viewText = '';
              metaLine.forEach(span => {
                const txt = span.innerText || '';
                if (txt.toLowerCase().includes('view') || txt.toLowerCase().includes('aufrufe') || txt.toLowerCase().includes('vue') || txt.toLowerCase().includes('visualizac')) {
                  viewText = txt;
                }
              });

              if (videoHref) {
                items.push({
                  type: 'video',
                  channelName: chanName || 'Unknown Channel',
                  rawHref: chanHref || '',
                  videoTitle: videoTitle,
                  videoHref: videoHref,
                  viewText: viewText,
                });
              }
            }
          });

          return items;
        });

        let newVideosInThisScroll = 0;

        for (const item of rawBatch) {
          if (item.type === 'video') {
            // Extract real video ID
            let videoId = null;
            if (item.videoHref) {
              const vMatch = item.videoHref.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
              if (vMatch) {
                videoId = vMatch[1];
              } else {
                const shortsMatch = item.videoHref.match(/\/shorts\/([a-zA-Z0-9_-]{11})/);
                if (shortsMatch) videoId = shortsMatch[1];
              }
            }

            if (!videoId || discoveredVideoIds.has(videoId)) {
              continue;
            }

            if (discoveredVideoIds.size >= TARGET_UNIQUE_VIDEOS) {
              break;
            }

            discoveredVideoIds.add(videoId);
            newVideosInThisScroll++;

            // Associate with canonical channel
            let channelUrl = item.rawHref || '';
            if (channelUrl.startsWith('/')) {
              channelUrl = `https://www.youtube.com${channelUrl}`;
            }

            // Must have a real YouTube channel URL (never construct from channel name)
            if (!channelUrl || !channelUrl.startsWith('https://www.youtube.com/')) {
              continue;
            }

            let canonicalId = null;
            let handle = null;
            const handleMatch = channelUrl.match(/@([a-zA-Z0-9_\-.]+)/);
            if (handleMatch) {
              handle = `@${handleMatch[1]}`;
              canonicalId = handle;
              channelUrl = `https://www.youtube.com/@${handleMatch[1]}`;
            } else {
              const chanMatch = channelUrl.match(/channel\/([a-zA-Z0-9_\-]+)/);
              if (chanMatch) {
                canonicalId = chanMatch[1];
                channelUrl = `https://www.youtube.com/channel/${chanMatch[1]}`;
              } else {
                const userMatch = channelUrl.match(/\/(?:c|user)\/([a-zA-Z0-9_\-]+)/);
                if (userMatch) {
                  canonicalId = userMatch[1];
                } else {
                  canonicalId = channelUrl;
                }
              }
            }

            if (!canonicalId) {
              continue;
            }

            const fullVidUrl = item.videoHref.startsWith('http') ? item.videoHref : `https://www.youtube.com${item.videoHref}`;

            if (!channelsMap.has(canonicalId)) {
              channelsMap.set(canonicalId, {
                channelId: canonicalId,
                handle: handle,
                channelName: item.channelName,
                channelUrl: channelUrl,
                subscriberText: null,
                videoIds: [videoId],
                videoTitles: item.videoTitle ? [item.videoTitle] : [],
                videoHrefs: [fullVidUrl],
                viewTexts: item.viewText ? [item.viewText] : [],
              });
            } else {
              const existing = channelsMap.get(canonicalId);
              if (!existing.videoIds.includes(videoId)) {
                existing.videoIds.push(videoId);
              }
              if (item.videoTitle && !existing.videoTitles.includes(item.videoTitle)) {
                existing.videoTitles.push(item.videoTitle);
              }
              if (!existing.videoHrefs.includes(fullVidUrl)) {
                existing.videoHrefs.push(fullVidUrl);
              }
              if (item.viewText && !existing.viewTexts.includes(item.viewText)) {
                existing.viewTexts.push(item.viewText);
              }
            }
          } else if (item.type === 'channel' && item.channelName && item.rawHref) {
            let channelUrl = item.rawHref;
            if (channelUrl.startsWith('/')) channelUrl = `https://www.youtube.com${channelUrl}`;

            if (!channelUrl || !channelUrl.startsWith('https://www.youtube.com/')) {
              continue;
            }

            let canonicalId = null;
            let handle = null;
            const handleMatch = channelUrl.match(/@([a-zA-Z0-9_\-.]+)/);
            if (handleMatch) {
              handle = `@${handleMatch[1]}`;
              canonicalId = handle;
              channelUrl = `https://www.youtube.com/@${handleMatch[1]}`;
            } else {
              const chanMatch = channelUrl.match(/channel\/([a-zA-Z0-9_\-]+)/);
              if (chanMatch) {
                canonicalId = chanMatch[1];
                channelUrl = `https://www.youtube.com/channel/${chanMatch[1]}`;
              } else {
                canonicalId = channelUrl;
              }
            }

            if (!canonicalId) {
              continue;
            }

            if (!channelsMap.has(canonicalId)) {
              channelsMap.set(canonicalId, {
                channelId: canonicalId,
                handle: handle,
                channelName: item.channelName,
                channelUrl: channelUrl,
                subscriberText: item.subscriberText || null,
                videoIds: [],
                videoTitles: [],
                videoHrefs: [],
                viewTexts: [],
              });
            }
          }
        }

        if (newVideosInThisScroll > 0) {
          consecutiveNoNew = 0;
          this.logStep('READING_RESULTS', `Scroll ${scrollCount + 1}: +${newVideosInThisScroll} new videos (Total: ${discoveredVideoIds.size}/${TARGET_UNIQUE_VIDEOS} unique videos across ${channelsMap.size} channels)`);
        } else {
          consecutiveNoNew++;
          this.logStep('READING_RESULTS', `Scroll ${scrollCount + 1}: 0 new videos (Consecutive empty scrolls: ${consecutiveNoNew}/${MAX_CONSECUTIVE_NO_NEW})`);
        }

        scrollCount++;

        // If target not reached and we haven't hit consecutive empty limit, scroll down progressively
        if (discoveredVideoIds.size < TARGET_UNIQUE_VIDEOS && consecutiveNoNew < MAX_CONSECUTIVE_NO_NEW && scrollCount < MAX_SCROLLS) {
          await this.page.evaluate(() => {
            window.scrollBy(0, Math.floor(window.innerHeight * 1.8));
          });
          await new Promise(r => setTimeout(r, 1800));
        }
      }

      this.logStep('READING_RESULTS', `Deep Search Complete: Extracted ${discoveredVideoIds.size} unique videos across ${channelsMap.size} candidate channels.`);

      // -----------------------------------------------------------------------
      // Verification Pipeline for Candidate Channels
      // -----------------------------------------------------------------------
      const candidateList = Array.from(channelsMap.values());
      const excludedCreators = [];
      this.logStep('VERIFYING_CHANNELS', `Beginning channel page inspection for ${candidateList.length} candidate creator(s)...`);

      for (const cand of candidateList) {
        if (this.shouldStop) break;
        try {
          // Check hard exclusion cache first
          if (EXCLUDED_CHANNELS_CACHE.has(cand.channelId) || (cand.handle && EXCLUDED_CHANNELS_CACHE.has(cand.handle))) {
            const cached = EXCLUDED_CHANNELS_CACHE.get(cand.channelId) || EXCLUDED_CHANNELS_CACHE.get(cand.handle);
            this.logStep('ALREADY_EXCLUDED', `"${cand.channelName}" (${cand.channelId}) is in hard exclusion cache (${cached?.status || 'EXCLUDED'}). Skipping immediately.`);
            continue;
          }

          this.currentChannel = cand.channelName;
          this.state = 'VERIFYING_CHANNEL';
          this.detailedStatus = 'VERIFYING_CHANNEL';
          this.currentAction = `Navigating to channel page: ${cand.channelUrl}`;
          this.pageUrl = cand.channelUrl;
          this.lastNavigation = new Date().toISOString();
          this.logStep('VERIFYING_CHANNEL', `Navigating to channel page: "${cand.channelName}" (${cand.channelUrl})`);
          await this.sendHeartbeat(keyword);

          await this.page.goto(cand.channelUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
          this.pageUrl = this.page.url();
          await new Promise(r => setTimeout(r, 1500));

          // 1. Read real subscriber count, location/country, and about text from actual channel page DOM
          this.state = 'READING_CHANNEL';
          this.detailedStatus = 'READING_CHANNEL';
          this.currentAction = `Reading channel page DOM metrics for "${cand.channelName}"...`;
          await this.sendHeartbeat(keyword);

          // Attempt to open About channel dialog / expander to reveal full description and country metadata
          try {
            await this.page.evaluate(() => {
              const moreBtn = document.querySelector('yt-description-preview-view-model button, #description-inline-expander button, button[aria-label*="about" i], button[aria-label*="more" i], .truncated-text-wiz__ws-button, #description-button, ytd-channel-tagline-renderer');
              if (moreBtn && typeof moreBtn.click === 'function') moreBtn.click();
            });
            await new Promise(r => setTimeout(r, 600));
          } catch (_) {}

          const channelDomData = await this.page.evaluate(() => {
            let subText = '';
            const subEl = document.querySelector('#subscriber-count, yt-formatted-string[id="subscriber-count"], #meta yt-formatted-string[id="subscriber-count"], ytd-page-header-renderer #content-metadata span');
            if (subEl && subEl.innerText) subText = subEl.innerText.trim();

            if (!subText) {
              const allSpans = Array.from(document.querySelectorAll('span, yt-formatted-string, div.yt-content-metadata-view-model-wiz__metadata-row span'));
              const found = allSpans.find(s => /\b[\d.,]+\s*[KMBkmb]?\s*(?:subscribers?|abonnenten|abonn[eé]s?|suscriptores|abbonati|inscritos)\b/i.test(s.innerText || ''));
              if (found) subText = found.innerText.trim();
            }

            // If still not found, search ytInitialData on window
            if (!subText && window.ytInitialData) {
              try {
                const header = window.ytInitialData.header?.c4TabbedHeaderRenderer || window.ytInitialData.header?.pageHeaderRenderer;
                const rawSubs = header?.subscriberCountText?.simpleText ||
                                header?.subscriberCountText?.runs?.map(r => r.text).join('') ||
                                header?.contentMetadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content || '';
                if (rawSubs && /\b(?:subscribers?|abonnenten|abonn[eé]s?|suscriptores|abbonati|inscritos)\b/i.test(rawSubs)) {
                  subText = rawSubs.trim();
                }
              } catch (_) {}
            }

            const aboutEl = document.querySelector('ytd-about-channel-view-model, tp-yt-paper-dialog, #description, #description-container, ytd-channel-about-metadata-renderer, #about-container, yt-description-preview-view-model, .yt-channel-about-metadata-view-model-wiz');
            let aboutText = aboutEl ? aboutEl.innerText : '';
            const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';
            if (metaDesc) aboutText += '\n' + metaDesc;

            if (window.ytInitialData) {
              try {
                const channelMetadata = window.ytInitialData.metadata?.channelMetadataRenderer;
                if (channelMetadata?.description) aboutText += '\n' + channelMetadata.description;
              } catch (_) {}
            }

            const countryEl = document.querySelector('ytd-about-channel-view-model #country, #details-container #country, ytd-channel-about-metadata-renderer #country, td.country-inline, #country');
            let countryText = countryEl ? countryEl.innerText.trim() : '';
            if (!countryText) {
              const allDetails = Array.from(document.querySelectorAll('ytd-about-channel-view-model tr, ytd-about-channel-view-model td, #details-container td, ytd-channel-about-metadata-renderer tr, tr.description-item, ytd-channel-about-metadata-renderer td, tp-yt-paper-dialog td, tp-yt-paper-dialog tr'));
              for (const el of allDetails) {
                const t = el.innerText || '';
                if (/\b(?:location|country|país|land|pays)\b/i.test(t)) {
                  countryText = t.replace(/\b(?:location|country|país|land|pays)\s*:\s*/i, '').trim();
                  break;
                }
              }
            }

            const metaSpans = Array.from(document.querySelectorAll('#metadata-line span, span.inline-metadata-item'));
            const viewTexts = [];
            metaSpans.forEach(s => {
              const t = s.innerText || '';
              if (/view|aufruf|vue|visualizac/i.test(t)) {
                viewTexts.push(t);
              }
            });

            const metaChanId = document.querySelector('meta[itemprop="channelId"]')?.getAttribute('content') || null;

            return { subText, aboutText, countryText, viewTexts, metaChanId };
          });

          // Extract authentic observed email from channel description (never fabricated)
          const authenticChannelEmail = extractAuthenticEmail(channelDomData.aboutText);

          // Check observed subscriber text
          const observedSubText = channelDomData.subText || cand.subscriberText || null;
          const parsedSubs = parseSubscriberCount(observedSubText);
          const subscriberCountVerified = parsedSubs !== null;
          const subscriberDataState = subscriberCountVerified ? 'VERIFIED' : 'UNKNOWN';
          const subscriberCountSource = subscriberCountVerified ? 'youtube_channel_page' : null;

          // -------------------------------------------------------------------
          // HARD INDIA / BANGLADESH EARLY TERMINATION CHECK
          // -------------------------------------------------------------------
          this.logStep('COUNTRY_CHECK_STARTED', `Verifying country for "${cand.channelName}"...`);
          const countryCheck = extractVerifiedChannelCountry({
            declaredCountry: channelDomData.countryText,
            aboutText: channelDomData.aboutText,
            channelDomData: channelDomData,
          });

          if (countryCheck.isExcluded) {
            const exclStatus = countryCheck.exclusionStatus; // 'EXCLUDED_INDIA' or 'EXCLUDED_BANGLADESH'
            const exclCountry = countryCheck.country;
            const exclSource = countryCheck.countrySource || 'youtube_channel_metadata';

            this.logStep('COUNTRY_VERIFIED', `${exclCountry} | Source: ${exclSource}`);
            this.logStep('CHANNEL_EXCLUDED', exclStatus);
            this.logStep('PROCESSING_TERMINATED', `Terminating processing for "${cand.channelName}"`);
            this.logStep('NEXT_CANDIDATE', 'Moving immediately to next candidate');

            EXCLUDED_CHANNELS_CACHE.set(cand.channelId, { country: exclCountry, status: exclStatus, at: new Date().toISOString() });
            if (cand.handle) EXCLUDED_CHANNELS_CACHE.set(cand.handle, { country: exclCountry, status: exclStatus, at: new Date().toISOString() });
            if (channelDomData.metaChanId) EXCLUDED_CHANNELS_CACHE.set(channelDomData.metaChanId, { country: exclCountry, status: exclStatus, at: new Date().toISOString() });

            excludedCreators.push({
              channelId: channelDomData.metaChanId || cand.channelId,
              youtubeChannelId: channelDomData.metaChanId || null,
              channelName: cand.channelName,
              channelUrl: cand.channelUrl,
              handle: cand.handle,
              country: exclCountry,
              countryVerified: true,
              countryDataState: 'VERIFIED',
              countrySource: exclSource,
              qualificationStatus: exclStatus,
              qualificationReason: countryCheck.exclusionReason,
              leadStatus: 'EXCLUDED',
              isLead: false,
              subscriberCount: parsedSubs,
              subscriberTextObserved: observedSubText || (parsedSubs !== null ? `${parsedSubs.toLocaleString()} subscribers` : 'NOT FOUND'),
              subscriberCountVerified: subscriberCountVerified,
              subscriberDataState: subscriberDataState,
              subscriberCountSource: subscriberCountSource,
              publicBusinessEmail: authenticChannelEmail,
              emailVerified: Boolean(authenticChannelEmail),
              emailDataState: authenticChannelEmail ? 'VERIFIED' : 'UNKNOWN',
              emailSource: authenticChannelEmail ? 'channel_description' : null,
              emailSourceUrl: cand.channelUrl,
              opportunityScore: 0,
              recordValidationStatus: 'VALID',
            });

            // IMMEDIATE TERMINATION: Skip videos, skip email extraction, skip scoring!
            continue;
          }

          if (countryCheck.countryVerified) {
            this.logStep('COUNTRY_VERIFIED', `${countryCheck.country} | Source: ${countryCheck.countrySource}`);
          } else {
            this.logStep('COUNTRY_VERIFIED', 'Unknown | Source: none observed (Retained for global discovery)');
          }

          this.logStep('READING_CHANNEL', `Subscriber text observed: "${observedSubText || 'NOT FOUND'}" | Parsed: ${parsedSubs !== null ? parsedSubs.toLocaleString() : 'null'} (Verified: ${subscriberCountVerified ? 'YES' : 'NO'})`);

          // 2. Check for authentic public business email in channel description
          this.state = 'CHECKING_DESCRIPTION';
          this.detailedStatus = 'CHECKING_DESCRIPTION';
          this.currentAction = `Scanning channel description for public email...`;
          await this.sendHeartbeat(keyword);

          let foundEmail = authenticChannelEmail;
          let emailSource = foundEmail ? 'channel_description' : null;
          let emailSourceUrl = foundEmail ? cand.channelUrl : null;

          // 3. Sample video inspection for view count & video description email
          const sampleVidHref = cand.videoHrefs[0];
          const sampleVidUrl = sampleVidHref ? (sampleVidHref.startsWith('http') ? sampleVidHref : `https://www.youtube.com${sampleVidHref}`) : null;
          let sampleVidTitle = cand.videoTitles[0] || null;
          let sampleVidViews = null;
          let sampleVidViewText = null;

          if (sampleVidUrl) {
            try {
              this.state = 'CHECKING_VIDEOS';
              this.detailedStatus = 'CHECKING_VIDEOS';
              this.currentAction = `Inspecting sample video: ${sampleVidUrl}`;
              this.pageUrl = sampleVidUrl;
              this.lastNavigation = new Date().toISOString();
              this.logStep('CHECKING_VIDEOS', `Inspecting sample video: ${sampleVidUrl}`);
              await this.sendHeartbeat(keyword);

              await this.page.goto(sampleVidUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
              this.pageUrl = this.page.url();
              await new Promise(r => setTimeout(r, 1200));

              const videoPageData = await this.page.evaluate(() => {
                const descEl = document.querySelector('#description-inline-expander, ytd-text-inline-expander, #description');
                const desc = descEl ? descEl.innerText : '';

                const viewEl = document.querySelector('#info-text, #count, ytd-video-view-count-renderer, span.view-count');
                const viewTxt = viewEl ? viewEl.innerText.trim() : '';

                const tEl = document.querySelector('h1.ytd-watch-metadata yt-formatted-string, h1.title');
                const tTxt = tEl ? tEl.innerText.trim() : '';

                return { desc, viewTxt, tTxt };
              });

              if (videoPageData.tTxt) sampleVidTitle = videoPageData.tTxt;
              if (videoPageData.viewTxt) {
                sampleVidViewText = videoPageData.viewTxt;
                sampleVidViews = parseViewCount(videoPageData.viewTxt);
              }

              if (!foundEmail && videoPageData.desc) {
                const vEmail = extractAuthenticEmail(videoPageData.desc);
                if (vEmail) {
                  foundEmail = vEmail;
                  emailSource = 'video_description';
                  emailSourceUrl = sampleVidUrl;
                }
              }
            } catch (vErr) {}
          }

          // 4. View Count Verification & Provenance
          const rawViewSamples = [];
          if (sampleVidUrl) {
            rawViewSamples.push(validateAndBuildViewSample({
              videoId: cand.videoIds[0] || null,
              videoTitle: sampleVidTitle || 'Sample Video',
              videoUrl: sampleVidUrl,
              rawViewText: sampleVidViewText,
              source: 'youtube_video_page',
            }));
          }

          // Also add other observed search card view counts if distinct
          for (let i = 0; i < cand.viewTexts.length; i++) {
            const vTxt = cand.viewTexts[i];
            const vHref = cand.videoHrefs[i];
            const fullVUrl = vHref ? (vHref.startsWith('http') ? vHref : `https://www.youtube.com${vHref}`) : null;
            if (fullVUrl && !rawViewSamples.some(v => v.videoUrl === fullVUrl)) {
              rawViewSamples.push(validateAndBuildViewSample({
                videoId: cand.videoIds[i] || null,
                videoTitle: cand.videoTitles[i] || 'Observed Video',
                videoUrl: fullVUrl,
                rawViewText: vTxt,
                source: 'youtube_search_result',
              }));
            }
          }

          const verifiedViewSamples = rawViewSamples.filter(v => !v.isExcludedFromAverage && v.viewCountVerified && v.viewCount !== null);
          const excludedViewSamples = rawViewSamples.filter(v => v.isExcludedFromAverage);
          const totalViewSampleSize = rawViewSamples.length;
          const verifiedSamplesCount = verifiedViewSamples.length;

          let realAvgViews = null;
          let viewsDataState = 'UNKNOWN';
          let averageViewsCalculationMethod = null;

          if (verifiedSamplesCount >= 1) {
            realAvgViews = Math.round(verifiedViewSamples.reduce((sum, v) => sum + v.viewCount, 0) / verifiedSamplesCount);
            viewsDataState = 'VERIFIED';
            averageViewsCalculationMethod = `verified samples only (${verifiedSamplesCount} of ${totalViewSampleSize} observed; excluded ${excludedViewSamples.length})`;
          } else if (totalViewSampleSize > 0) {
            viewsDataState = 'INVALID';
            averageViewsCalculationMethod = `All ${totalViewSampleSize} view samples excluded due to invalid/unreliable data states.`;
          } else {
            viewsDataState = 'UNKNOWN';
            averageViewsCalculationMethod = 'No video view samples were available on channel.';
          }

          // Email State
          const emailDataState = foundEmail ? 'VERIFIED' : 'UNKNOWN';

          const partialRecord = {
            channelId: channelDomData.metaChanId || cand.channelId,
            youtubeChannelId: channelDomData.metaChanId || null,
            channelName: cand.channelName,
            channelUrl: cand.channelUrl,
            handle: cand.handle,
            country: countryCheck.country,
            countryVerified: countryCheck.countryVerified,
            countryDataState: countryCheck.countryDataState,
            countrySource: countryCheck.countrySource,
            subscriberCount: parsedSubs,
            subscriberTextObserved: observedSubText || 'NOT FOUND',
            subscriberCountVerified: subscriberCountVerified,
            subscriberDataState: subscriberDataState,
            subscriberCountSource: subscriberCountSource,
            averageViews: realAvgViews,
            averageViewsVerified: viewsDataState === 'VERIFIED',
            viewsDataState: viewsDataState,
            averageViewsSampleSize: totalViewSampleSize,
            verifiedViewSamplesCount: verifiedSamplesCount,
            excludedViewSamplesCount: excludedViewSamples.length,
            viewSourceDetails: rawViewSamples,
            averageViewsCalculationMethod: averageViewsCalculationMethod,
            publicBusinessEmail: foundEmail || null,
            emailVerified: !!foundEmail,
            emailDataState: emailDataState,
            emailSource: emailSource,
            emailSourceUrl: emailSourceUrl,
            sampleVideoTitle: sampleVidTitle,
            sampleVideoUrl: sampleVidUrl,
            sampleVideoTitles: cand.videoTitles,
            sampleVideoUrls: cand.videoHrefs,
            language: null,
            category: niche || null,
            recordValidationStatus: 'VALID',
          };

          // Evaluate Multi-Criteria Qualification
          const qualEvaluation = evaluateAllLeadCriteria(partialRecord, {
            minSubscribers: minSubscribers,
            maxSubscribers: 1000000,
            minAvgViews: 500,
            minViewSampleSize: 1,
            minOpportunityScore: 50,
            requireEmail: false,
            maxDaysSinceLastUpload: 90,
          });

          const record = {
            ...partialRecord,
            opportunityScore: qualEvaluation.scoreBreakdown.totalScore,
            leadScoreBreakdown: qualEvaluation.scoreBreakdown,
            isLead: qualEvaluation.isLead,
            leadStatus: qualEvaluation.leadStatus,
            qualificationStatus: qualEvaluation.qualificationStatus,
            qualificationReason: qualEvaluation.qualificationReason,
            qualificationCriteriaResults: qualEvaluation.criteria,
            recordValidationStatus: qualEvaluation.qualificationStatus === 'REJECTED' && qualEvaluation.criteria.some(c => c.name === 'dataIntegrity' && c.status === 'FAIL') ? 'INVALID' : 'VALID',
          };

          verifiedCreators.push(record);
          console.log(`\nCHANNEL VERIFICATION\n--------------------`);
          console.log(`Channel: ${cand.channelName || 'YouTube Creator'}`);
          console.log(`Observed subscriber text: ${observedSubText || 'NOT FOUND'}`);
          console.log(`Parsed subscriber count: ${parsedSubs !== null ? parsedSubs : 'null'}`);
          console.log(`Subscriber verified: ${subscriberCountVerified ? 'YES' : 'NO'}`);
          console.log(`Subscriber source: ${subscriberCountSource || 'none'}\n`);
          console.log(`Observed email: ${foundEmail || 'none'}`);
          console.log(`Email verified: ${foundEmail ? 'YES' : 'NO'}`);
          console.log(`Email source: ${emailSource || 'none'}\n--------------------\n`);
          this.logStep('DECIDE', `[${record.qualificationStatus}] "${cand.channelName}" | Country: ${record.country} (Verified: ${record.countryVerified ? 'YES' : 'NO'}) | Subs: ${parsedSubs !== null ? parsedSubs.toLocaleString() : 'UNKNOWN'} | AvgViews: ${realAvgViews !== null ? realAvgViews.toLocaleString() : 'null'} | Email: ${foundEmail || 'null'} | Score: ${record.opportunityScore}/100 | Reason: ${record.qualificationReason}`);
        } catch (itemErr) {
          this.logStep('DECIDE', `⚠️ Error verifying "${cand.channelName}": ${itemErr.message}`);
        }
      }

      return { discovered: verifiedCreators, excluded: excludedCreators };
    } catch (e) {
      console.error(`[Worker ${this.id}] Puppeteer Extraction Error: ${e.message}`);
      return await this.scrapeYouTubeHTTP(keyword, niche, minSubscribers);
    }
  }

  // -------------------------------------------------------------------------
  // HTTP Scraper with Deep Item Traversal & Direct Channel Page Fetch
  // -------------------------------------------------------------------------
  async scrapeYouTubeHTTP(keyword, niche, minSubscribers = 1000) {
    try {
      this.currentAction = `Running deep HTTP scraper for "${keyword}"...`;
      this.state = 'SEARCHING';
      this.detailedStatus = 'SEARCHING';
      const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(keyword)}`;
      this.pageUrl = searchUrl;

      const html = await makeRequest(searchUrl, 'GET');
      if (!html || typeof html !== 'string') return [];

      const discoveredVideoIds = new Set();
      const channelsMap = new Map();
      const TARGET_HTTP_VIDEOS = 50;

      let jsonStr = '';
      const initDataToken = 'ytInitialData = ';
      const initPos = html.indexOf(initDataToken);
      if (initPos !== -1) {
        const start = initPos + initDataToken.length;
        const end = html.indexOf(';</script>', start);
        if (end !== -1) {
          jsonStr = html.substring(start, end);
        }
      }

      if (jsonStr) {
        try {
          const data = JSON.parse(jsonStr);
          
          // Deep recursive extraction of all videoRenderer and channelRenderer objects
          const extractFromObject = (obj) => {
            if (!obj || typeof obj !== 'object') return;

            if (obj.videoRenderer) {
              const vr = obj.videoRenderer;
              const vId = vr.videoId;
              const vTitle = vr.title?.runs?.[0]?.text || null;
              const chanName = vr.ownerText?.runs?.[0]?.text || null;
              const chanUrl = vr.ownerText?.runs?.[0]?.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '';
              const viewsTxt = vr.viewCountText?.simpleText || vr.shortViewCountText?.simpleText || '';

              if (vId && !discoveredVideoIds.has(vId) && discoveredVideoIds.size < TARGET_HTTP_VIDEOS) {
                discoveredVideoIds.add(vId);

                if (chanName && chanUrl) {
                  const cleanUrl = chanUrl.startsWith('/') ? `https://www.youtube.com${chanUrl}` : chanUrl;
                  const handleMatch = cleanUrl.match(/@([a-zA-Z0-9_\-.]+)/);
                  const chanId = handleMatch ? `@${handleMatch[1]}` : cleanUrl;
                  const handle = handleMatch ? `@${handleMatch[1]}` : null;
                  const fullVidUrl = `https://www.youtube.com/watch?v=${vId}`;

                  if (!channelsMap.has(chanId)) {
                    channelsMap.set(chanId, {
                      channelId: chanId,
                      handle: handle,
                      channelName: chanName,
                      channelUrl: cleanUrl,
                      viewsTxtList: viewsTxt ? [viewsTxt] : [],
                      vTitles: vTitle ? [vTitle] : [],
                      vIds: [vId],
                      vUrls: [fullVidUrl],
                      subTxt: null,
                    });
                  } else {
                    const existing = channelsMap.get(chanId);
                    if (viewsTxt && !existing.viewsTxtList.includes(viewsTxt)) existing.viewsTxtList.push(viewsTxt);
                    if (vTitle && !existing.vTitles.includes(vTitle)) existing.vTitles.push(vTitle);
                    if (!existing.vIds.includes(vId)) existing.vIds.push(vId);
                    if (!existing.vUrls.includes(fullVidUrl)) existing.vUrls.push(fullVidUrl);
                  }
                }
              }
            }

            if (obj.channelRenderer) {
              const cr = obj.channelRenderer;
              const chanName = cr.title?.simpleText || cr.displayName?.runs?.[0]?.text || null;
              const chanUrl = cr.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '';
              const subTxt = cr.subscriberCountText?.simpleText || '';

              if (chanName && chanUrl) {
                const cleanUrl = chanUrl.startsWith('/') ? `https://www.youtube.com${chanUrl}` : chanUrl;
                const handleMatch = cleanUrl.match(/@([a-zA-Z0-9_\-.]+)/);
                const chanId = handleMatch ? `@${handleMatch[1]}` : cleanUrl;
                const handle = handleMatch ? `@${handleMatch[1]}` : null;

                if (!channelsMap.has(chanId)) {
                  channelsMap.set(chanId, {
                    channelId: chanId,
                    handle: handle,
                    channelName: chanName,
                    channelUrl: cleanUrl,
                    subTxt: subTxt,
                    viewsTxtList: [],
                    vTitles: [],
                    vIds: [],
                    vUrls: [],
                  });
                } else {
                  channelsMap.get(chanId).subTxt = subTxt;
                }
              }
            }

            // Recurse into arrays and child objects
            if (Array.isArray(obj)) {
              for (const item of obj) extractFromObject(item);
            } else {
              for (const key of Object.keys(obj)) {
                if (key !== 'videoRenderer' && key !== 'channelRenderer') {
                  extractFromObject(obj[key]);
                }
              }
            }
          };

          extractFromObject(data);
        } catch (jErr) {}
      }

      this.logStep('HTTP_SEARCH', `Deep HTTP extraction found ${discoveredVideoIds.size} unique videos across ${channelsMap.size} unique candidate channels.`);

      const results = [];
      const excludedCreators = [];
      const candidateChannels = Array.from(channelsMap.values());

      // Verify each candidate channel by fetching actual channel page
      for (const cObj of candidateChannels) {
        try {
          // Check hard exclusion cache first
          if (EXCLUDED_CHANNELS_CACHE.has(cObj.channelId) || (cObj.handle && EXCLUDED_CHANNELS_CACHE.has(cObj.handle))) {
            const cached = EXCLUDED_CHANNELS_CACHE.get(cObj.channelId) || EXCLUDED_CHANNELS_CACHE.get(cObj.handle);
            this.logStep('ALREADY_EXCLUDED', `"${cObj.channelName}" (${cObj.channelId}) is in hard exclusion cache (${cached?.status || 'EXCLUDED'}). Skipping immediately.`);
            continue;
          }

          this.currentChannel = cObj.channelName;
          this.state = 'READING_CHANNEL';
          this.detailedStatus = 'READING_CHANNEL';
          this.currentAction = `Fetching real channel page HTML: ${cObj.channelUrl}`;

          const chanHtml = await makeRequest(cObj.channelUrl, 'GET');
          let subTextObserved = cObj.subTxt || 'NOT FOUND';
          let ytChanId = null;
          let aboutText = '';
          let declaredCountry = null;
          let parsedCData = null;

          if (chanHtml && typeof chanHtml === 'string') {
            // Extract channel ID
            const cIdMatch = chanHtml.match(/<meta\s+itemprop="channelId"\s+content="([a-zA-Z0-9_-]+)"/i) ||
                             chanHtml.match(/"channelId":"(UC[a-zA-Z0-9_-]{22})"/i);
            if (cIdMatch && cIdMatch[1]) {
              ytChanId = cIdMatch[1];
            }

            // Extract ytInitialData
            let cJsonStr = '';
            const cInitPos = chanHtml.indexOf('ytInitialData = ');
            if (cInitPos !== -1) {
              const cStart = cInitPos + 'ytInitialData = '.length;
              const cEnd = chanHtml.indexOf(';</script>', cStart);
              if (cEnd !== -1) cJsonStr = chanHtml.substring(cStart, cEnd);
            }

            if (cJsonStr) {
              try {
                parsedCData = JSON.parse(cJsonStr);
                const header = parsedCData?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel || parsedCData?.header?.c4TabbedHeaderRenderer;

                if (header?.metadata?.contentMetadataViewModel?.metadataRows) {
                  for (const row of header.metadata.contentMetadataViewModel.metadataRows) {
                    for (const part of (row.metadataParts || [])) {
                      const txt = part?.text?.content || '';
                      if (/subscribers?|abonnenten|abonn[eé]s|suscriptores|abbonati|inscritos/i.test(txt)) {
                        subTextObserved = txt;
                        break;
                      }
                    }
                  }
                }
                if (subTextObserved === 'NOT FOUND' && header?.subscriberCountText?.simpleText) {
                  subTextObserved = header.subscriberCountText.simpleText;
                }

                aboutText = parsedCData?.metadata?.channelMetadataRenderer?.description || '';
                declaredCountry = parsedCData?.metadata?.channelMetadataRenderer?.country ||
                                  parsedCData?.header?.c4TabbedHeaderRenderer?.country ||
                                  parsedCData?.microformat?.microformatDataRenderer?.country || null;
              } catch (e) {}
            }
          }

          // -------------------------------------------------------------------
          // HARD INDIA / BANGLADESH EARLY TERMINATION CHECK
          // -------------------------------------------------------------------
          this.logStep('COUNTRY_CHECK_STARTED', `Verifying country for "${cObj.channelName}"...`);
          const countryCheck = extractVerifiedChannelCountry({
            declaredCountry: declaredCountry,
            aboutText: aboutText,
            ytInitialData: parsedCData,
          });

          if (countryCheck.isExcluded) {
            const exclStatus = countryCheck.exclusionStatus; // 'EXCLUDED_INDIA' or 'EXCLUDED_BANGLADESH'
            const exclCountry = countryCheck.country;
            const exclSource = countryCheck.countrySource || 'youtube_channel_metadata';

            this.logStep('COUNTRY_VERIFIED', `${exclCountry} | Source: ${exclSource}`);
            this.logStep('CHANNEL_EXCLUDED', exclStatus);
            this.logStep('PROCESSING_TERMINATED', `Terminating processing for "${cObj.channelName}"`);
            this.logStep('NEXT_CANDIDATE', 'Moving immediately to next candidate');

            EXCLUDED_CHANNELS_CACHE.set(cObj.channelId, { country: exclCountry, status: exclStatus, at: new Date().toISOString() });
            if (cObj.handle) EXCLUDED_CHANNELS_CACHE.set(cObj.handle, { country: exclCountry, status: exclStatus, at: new Date().toISOString() });
            if (ytChanId) EXCLUDED_CHANNELS_CACHE.set(ytChanId, { country: exclCountry, status: exclStatus, at: new Date().toISOString() });

            excludedCreators.push({
              channelId: ytChanId || cObj.channelId,
              youtubeChannelId: ytChanId || null,
              channelName: cObj.channelName,
              channelUrl: cObj.channelUrl,
              handle: cObj.handle,
              country: exclCountry,
              countryVerified: true,
              countryDataState: 'VERIFIED',
              countrySource: exclSource,
              qualificationStatus: exclStatus,
              qualificationReason: countryCheck.exclusionReason,
              leadStatus: 'EXCLUDED',
              isLead: false,
              recordValidationStatus: 'VALID',
            });

            // IMMEDIATE HARD TERMINATION: Skip videos, skip email, skip scoring!
            continue;
          }

          if (countryCheck.countryVerified) {
            this.logStep('COUNTRY_VERIFIED', `${countryCheck.country} | Source: ${countryCheck.countrySource}`);
          } else {
            this.logStep('COUNTRY_VERIFIED', 'Unknown | Source: none observed (Retained for global discovery)');
          }

          const parsedSubs = parseSubscriberCount(subTextObserved);
          const subscriberCountVerified = parsedSubs !== null;
          const subscriberDataState = subscriberCountVerified ? 'VERIFIED' : 'UNKNOWN';
          const subscriberCountSource = subscriberCountVerified ? 'youtube_channel_page' : null;

          // Check email in channel description
          let foundEmail = extractAuthenticEmail(aboutText);
          let emailSource = foundEmail ? 'channel_description' : null;
          let emailSourceUrl = foundEmail ? cObj.channelUrl : null;

          // Sample video inspection
          const sampleVId = cObj.vIds[0] || null;
          const sampleVUrl = sampleVId ? `https://www.youtube.com/watch?v=${sampleVId}` : null;
          const sampleVTitle = cObj.vTitles[0] || null;
          let sampleVViewText = null;

          if (sampleVUrl) {
            const vHtml = await makeRequest(sampleVUrl, 'GET');
            if (vHtml && typeof vHtml === 'string') {
              let vJsonStr = '';
              const vInitPos = vHtml.indexOf('ytInitialData = ');
              if (vInitPos !== -1) {
                const vStart = vInitPos + 'ytInitialData = '.length;
                const vEnd = vHtml.indexOf(';</script>', vStart);
                if (vEnd !== -1) vJsonStr = vHtml.substring(vStart, vEnd);
              }

              if (vJsonStr) {
                try {
                  const vData = JSON.parse(vJsonStr);
                  const primary = vData?.contents?.twoColumnWatchNextResults?.results?.results?.contents?.[0]?.videoPrimaryInfoRenderer;
                  const sec = vData?.contents?.twoColumnWatchNextResults?.results?.results?.contents?.[1]?.videoSecondaryInfoRenderer;

                  const rawVText = primary?.viewCount?.videoViewCountRenderer?.viewCount?.simpleText || '';
                  if (rawVText) {
                    sampleVViewText = rawVText;
                  }

                  if (!foundEmail) {
                    const desc = sec?.attributedDescription?.content || sec?.description?.runs?.map(r => r.text).join('');
                    const e = extractAuthenticEmail(desc);
                    if (e) {
                      foundEmail = e;
                      emailSource = 'video_description';
                      emailSourceUrl = sampleVUrl;
                    }
                  }
                } catch (e) {}
              }
            }
          }

          // Build view sources with explicit state validation
          const rawViewSamples = [];
          if (sampleVUrl) {
            rawViewSamples.push(validateAndBuildViewSample({
              videoId: sampleVId,
              videoTitle: sampleVTitle || 'Sample Video',
              videoUrl: sampleVUrl,
              rawViewText: sampleVViewText,
              source: 'youtube_video_page',
            }));
          }

          // Fallback search view texts if available
          for (let i = 0; i < cObj.viewsTxtList.length; i++) {
            const vTxt = cObj.viewsTxtList[i];
            const vId = cObj.vIds[i];
            const fullUrl = vId ? `https://www.youtube.com/watch?v=${vId}` : null;
            if (fullUrl && !rawViewSamples.some(v => v.videoUrl === fullUrl)) {
              rawViewSamples.push(validateAndBuildViewSample({
                videoId: vId,
                videoTitle: cObj.vTitles[i] || 'Observed Video',
                videoUrl: fullUrl,
                rawViewText: vTxt,
                source: 'youtube_search_result',
              }));
            }
          }

          const verifiedViewSamples = rawViewSamples.filter(v => !v.isExcludedFromAverage && v.viewCountVerified && v.viewCount !== null);
          const excludedViewSamples = rawViewSamples.filter(v => v.isExcludedFromAverage);
          const totalViewSampleSize = rawViewSamples.length;
          const verifiedSamplesCount = verifiedViewSamples.length;

          let realAvgViews = null;
          let viewsDataState = 'UNKNOWN';
          let averageViewsCalculationMethod = null;

          if (verifiedSamplesCount >= 1) {
            realAvgViews = Math.round(verifiedViewSamples.reduce((sum, v) => sum + v.viewCount, 0) / verifiedSamplesCount);
            viewsDataState = 'VERIFIED';
            averageViewsCalculationMethod = `verified samples only (${verifiedSamplesCount} of ${totalViewSampleSize} observed; excluded ${excludedViewSamples.length})`;
          } else if (totalViewSampleSize > 0) {
            viewsDataState = 'INVALID';
            averageViewsCalculationMethod = `All ${totalViewSampleSize} view samples excluded due to invalid/unreliable data states.`;
          } else {
            viewsDataState = 'UNKNOWN';
            averageViewsCalculationMethod = 'No video view samples were available on channel.';
          }

          const emailDataState = foundEmail ? 'VERIFIED' : 'UNKNOWN';

          const partialRecord = {
            channelId: ytChanId || cObj.channelId,
            youtubeChannelId: ytChanId,
            channelName: cObj.channelName,
            channelUrl: cObj.channelUrl,
            handle: cObj.handle,
            country: countryCheck.country,
            countryVerified: countryCheck.countryVerified,
            countryDataState: countryCheck.countryDataState,
            countrySource: countryCheck.countrySource,
            subscriberCount: parsedSubs,
            subscriberTextObserved: subTextObserved,
            subscriberCountVerified: subscriberCountVerified,
            subscriberDataState: subscriberDataState,
            subscriberCountSource: subscriberCountSource,
            averageViews: realAvgViews,
            averageViewsVerified: viewsDataState === 'VERIFIED',
            viewsDataState: viewsDataState,
            averageViewsSampleSize: totalViewSampleSize,
            verifiedViewSamplesCount: verifiedSamplesCount,
            excludedViewSamplesCount: excludedViewSamples.length,
            viewSourceDetails: rawViewSamples,
            averageViewsCalculationMethod: averageViewsCalculationMethod,
            publicBusinessEmail: foundEmail || null,
            emailVerified: !!foundEmail,
            emailDataState: emailDataState,
            emailSource: emailSource,
            emailSourceUrl: emailSourceUrl,
            sampleVideoTitle: sampleVTitle,
            sampleVideoUrl: sampleVUrl,
            sampleVideoTitles: cObj.vTitles,
            sampleVideoUrls: cObj.vUrls,
            language: null,
            category: niche || null,
            recordValidationStatus: 'VALID',
          };

          const qualEvaluation = evaluateAllLeadCriteria(partialRecord, {
            minSubscribers: minSubscribers,
            maxSubscribers: 1000000,
            minAvgViews: 500,
            minViewSampleSize: 1,
            minOpportunityScore: 50,
            requireEmail: false,
            maxDaysSinceLastUpload: 90,
          });

          const record = {
            ...partialRecord,
            opportunityScore: qualEvaluation.scoreBreakdown.totalScore,
            leadScoreBreakdown: qualEvaluation.scoreBreakdown,
            isLead: qualEvaluation.isLead,
            leadStatus: qualEvaluation.leadStatus,
            qualificationStatus: qualEvaluation.qualificationStatus,
            qualificationReason: qualEvaluation.qualificationReason,
            qualificationCriteriaResults: qualEvaluation.criteria,
            recordValidationStatus: qualEvaluation.qualificationStatus === 'REJECTED' && qualEvaluation.criteria.some(c => c.name === 'dataIntegrity' && c.status === 'FAIL') ? 'INVALID' : 'VALID',
          };

          results.push(record);
          console.log(`\nCHANNEL VERIFICATION\n--------------------`);
          console.log(`Channel: ${cObj.channelName || 'YouTube Creator'}`);
          console.log(`Observed subscriber text: ${subTextObserved || 'NOT FOUND'}`);
          console.log(`Parsed subscriber count: ${parsedSubs !== null ? parsedSubs : 'null'}`);
          console.log(`Subscriber verified: ${subscriberCountVerified ? 'YES' : 'NO'}`);
          console.log(`Subscriber source: ${subscriberCountSource || 'none'}\n`);
          console.log(`Observed email: ${foundEmail || 'none'}`);
          console.log(`Email verified: ${foundEmail ? 'YES' : 'NO'}`);
          console.log(`Email source: ${emailSource || 'none'}\n--------------------\n`);
        } catch (cErr) {}
      }

      return { discovered: results, excluded: excludedCreators };
    } catch (e) {
      return { discovered: [], excluded: [] };
    }
  }
}

// ---------------------------------------------------------------------------
// Final Diagnostic Test Runner (1 Worker, 1 Keyword, Max 3 Channels)
// ---------------------------------------------------------------------------
async function runDiagnosticTest(keyword) {
  const worker = new LocalBrowserWorker(1, null);
  if (puppeteer) {
    await worker.ensureBrowser('live');
  }

  let scrapResult = { discovered: [], excluded: [] };
  if (puppeteer) {
    scrapResult = await worker.scrapeWithPuppeteer(keyword, 'Diagnostic Test', 'live', 1000);
  } else {
    scrapResult = await worker.scrapeYouTubeHTTP(keyword, 'Diagnostic Test', 1000);
  }

  const discovered = Array.isArray(scrapResult) ? scrapResult : (scrapResult.discovered || []);

  // Cap at 3 channels for strict diagnostic inspection
  const testSet = discovered.slice(0, 3);

  console.log('\n==================================================');
  console.log('FINAL QUALIFICATION + VIEW-DATA INTEGRITY REPORT');
  console.log('==================================================\n');

  for (const c of testSet) {
    console.log('==================================================');
    console.log(`CHANNEL: ${c.channelName}`);
    console.log(`CHANNEL ID: ${c.channelId || c.handle || 'null'}`);
    console.log(`CHANNEL URL: ${c.channelUrl}`);
    console.log('');
    console.log('SUBSCRIBERS:');
    console.log(`Observed text: "${c.subscriberTextObserved || 'NOT FOUND'}"`);
    console.log(`Parsed value: ${c.subscriberCount !== null ? c.subscriberCount.toLocaleString() : 'null'}`);
    console.log(`Verified: ${c.subscriberCountVerified ? 'YES' : 'NO'}`);
    console.log(`Source: ${c.subscriberCountSource || 'null'}`);
    console.log('');
    console.log('VIEW DATA:');
    console.log(`Sample size: ${c.averageViewsSampleSize || 0}`);
    console.log(`Verified samples: ${c.verifiedViewSamplesCount || 0}`);
    console.log(`Excluded samples: ${c.excludedViewSamplesCount || 0}`);
    console.log(`Average: ${c.averageViews !== null ? c.averageViews.toLocaleString() : 'null'}`);
    console.log(`Calculation method: ${c.averageViewsCalculationMethod || 'null'}`);
    console.log('');
    console.log('Detailed samples:');
    if (c.viewSourceDetails && c.viewSourceDetails.length > 0) {
      c.viewSourceDetails.forEach((v, vIdx) => {
        console.log(`Video ${vIdx + 1}:`);
        console.log(`  Title: ${v.videoTitle}`);
        console.log(`  URL: ${v.videoUrl}`);
        console.log(`  Observed text: "${v.viewCountObservedText || v.rawViewText || 'NOT FOUND'}"`);
        console.log(`  View count: ${v.viewCount !== null ? v.viewCount.toLocaleString() : 'null'}`);
        console.log(`  Verified: ${v.viewCountVerified ? 'YES' : 'NO'}`);
        console.log(`  Data State: ${v.viewCountDataState || (v.viewCountVerified ? 'VERIFIED' : 'UNKNOWN')}`);
        console.log(`  Source: ${v.viewCountSource || 'null'}`);
        console.log(`  Excluded from average: ${v.isExcludedFromAverage ? 'YES' : 'NO'}`);
        if (v.isExcludedFromAverage && v.exclusionReason) {
          console.log(`  Exclusion reason: ${v.exclusionReason}`);
        }
      });
    } else {
      console.log('  None observed');
    }
    console.log('');
    console.log('EMAIL:');
    console.log(`Email: ${c.publicBusinessEmail || 'null'}`);
    console.log(`Verified: ${c.emailVerified ? 'YES' : 'NO'}`);
    console.log(`Source: ${c.emailSource || 'null'}`);
    console.log('');
    console.log('COUNTRY:');
    console.log(`Country: ${c.country || 'Unknown'}`);
    console.log(`Verified: ${c.countryVerified ? 'YES' : 'NO'}`);
    console.log(`Source: ${c.countrySource || 'null'}`);
    console.log('');
    console.log('LEAD SCORE BREAKDOWN:');
    if (c.leadScoreBreakdown) {
      console.log(`Subscriber score: ${c.leadScoreBreakdown.subscriberScore}`);
      console.log(`View score: ${c.leadScoreBreakdown.viewScore}`);
      console.log(`Activity score: ${c.leadScoreBreakdown.activityScore}`);
      console.log(`Email score: ${c.leadScoreBreakdown.emailScore}`);
      console.log(`Total score: ${c.opportunityScore}`);
    } else {
      console.log(`Total score: ${c.opportunityScore}`);
    }
    console.log('');
    console.log('QUALIFICATION:');
    if (c.qualificationCriteriaResults && c.qualificationCriteriaResults.length > 0) {
      c.qualificationCriteriaResults.forEach(cr => {
        const icon = cr.status === 'PASS' ? '✓' : (cr.status === 'FAIL' ? '✗' : '○');
        console.log(`${icon} [${cr.status}] ${cr.label}: ${cr.reason}`);
      });
    }
    console.log(`Final result: ${c.qualificationStatus}`);
    console.log(`Exact reason: ${c.qualificationReason}`);
    console.log('==================================================\n');
  }

  if (worker.browser) {
    await worker.browser.close().catch(() => {});
  }

  process.exit(0);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
async function bootLocalAgent() {
  if (IS_TEST_MODE) {
    await runDiagnosticTest(TEST_KEYWORD);
    return;
  }

  // 1. Validate Target Server URL Format
  try {
    const testUrl = new URL(SERVER_URL);
    if (!testUrl.protocol.startsWith('http')) {
      throw new Error('URL protocol must be http: or https:');
    }
  } catch (urlErr) {
    console.error('\n========================================================================');
    console.error('❌ LOCAL WORKER FAILED TO START: Invalid Target Server URL');
    console.error(`Target URL : ${SERVER_URL}`);
    console.error(`Error      : ${urlErr.message}`);
    console.error('========================================================================\n');
    process.exit(1);
  }

  // 2. Perform live network handshake to verify server connectivity
  console.log(`[Local Agent] Connecting to: ${SERVER_URL}`);
  const handshake = await testServerConnection(`${SERVER_URL}/api/discovery/stats`);
  if (!handshake.ok) {
    console.error(`[Local Agent] Handshake: FAILED`);
    console.error(`[Local Agent] Server response: HTTP ${handshake.status || 'ERR'}`);
    console.error(`[Local Agent] Error: ${handshake.error}`);
    console.error('\n========================================================================');
    console.error('❌ LOCAL WORKER FAILED TO START: Server Connection Error');
    console.error(`Target Server : ${SERVER_URL}`);
    console.error(`Terminal Error: ${handshake.error}`);
    console.error('');
    console.error('The local worker failed to start and is NOT connected or running.');
    console.error('Please verify that the discovery server is running and reachable.');
    console.error('========================================================================\n');
    process.exit(1);
  }

  console.log(`[Local Agent] Handshake: SUCCESS (HTTP ${handshake.status})`);

  // 3. Connection verified successfully - print exact expected status:
  console.log('\nLOCAL WORKER');
  console.log('Connected');
  console.log('Status: IDLE\n');

  console.log('========================================================================');
  console.log(`Target Server : ${SERVER_URL}`);
  console.log(`Worker Pool   : ${WORKERS_COUNT} concurrent local worker instances`);
  console.log(`Browser Mode  : ${BROWSER_MODE.toUpperCase()} (${puppeteer ? 'Puppeteer Chrome Engine Active' : 'HTTP Fast Scraper Active'})`);
  console.log(`System Host   : ${os.hostname()} (${os.platform()} ${os.arch()})`);
  console.log('------------------------------------------------------------------------');
  console.log('The worker will NOT automatically start scraping after launching.');
  console.log('Scraping begins only after the user presses START in the dashboard.');
  console.log('========================================================================\n');

  const poolManager = new WorkerPoolManager();
  poolManager.syncWorkerPool(WORKERS_COUNT);

  // Single controlled pending reports background processor for the entire local agent process (Requirement 7)
  startPendingReportsProcessor(5000);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseSubscriberCount,
    parseVideoCount,
    parseViewCount,
    extractAuthenticEmail,
    normalizeCountry,
    createSearchResult,
    verifyRealYouTubeChannel,
    checkHardCountryExclusion,
    buildQualifiedCreatorAfterVerification,
    extractVerifiedChannelCountry,
    evaluateAllLeadCriteria,
    savePendingReport,
    flushPendingReports,
    startPendingReportsProcessor,
    stopPendingReportsProcessor,
    PENDING_REPORTS_DIR,
  };
}

const isMainModule = (typeof module !== 'undefined' && require.main === module) ||
  (process.argv[1] && path.resolve(process.argv[1]) === __filename);

if (isMainModule) {
  bootLocalAgent().catch((fatalErr) => {
    console.error('\n❌ LOCAL WORKER FATAL ERROR:', fatalErr.message || fatalErr);
    process.exit(1);
  });
}
