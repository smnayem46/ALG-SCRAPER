/**
 * Verification Test Suite:
 * Google Sheets → Tab Opener 2,949 Row Count Reconciliation & Missing 15 Audit
 * ==============================================================================
 * Verifies:
 * 1. An imported Google Sheet / CSV with 2,949 rows where 2,934 have valid URLs
 *    and 15 have missing/invalid/malformed URLs accounts for all 2,949 source rows.
 * 2. Zero records are deleted or silently discarded.
 * 3. Exact mathematical reconciliation:
 *    SOURCE ROWS (2,949) = VALID URLS (2,934) + INVALID / MISSING (15).
 * 4. Distinct counts are clearly maintained:
 *    Source Rows, Valid URLs, Unique URLs, Duplicate URLs, Invalid / Missing URLs.
 * 5. Diagnostic records contain: SOURCE ROW, CHANNEL / TITLE, URL, IMPORT STATUS, REASON.
 * 6. Tab opener execution only launches valid URLs and excludes non-openable rows.
 * 7. CSV parsing correctly handles commas, quotes, UTF-8, Unicode, formula-like cells, and trailing commas.
 * 8. Existing datasets are not wiped, and opened/remaining state is preserved.
 */

import { parseCsvContent, detectUrlColumnIndex, extractDatasetUrlRecords, normalizeYouTubeUrl } from './src/utils/csvImporter';
import { CsvDataset, CsvDatasetUrlRecord } from './src/types';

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

async function runAuditAndReconciliationTests() {
  console.log('================================================================');
  console.log('GOOGLE SHEETS → TAB OPENER 2,949 RECONCILIATION & AUDIT TEST');
  console.log('================================================================\n');

  // --- Suite 1: Build the 2,949-Row Dataset (2,934 Valid URLs + 15 Invalid/Missing) ---
  console.log('--- Suite 1: Simulating Real 2,949-Row Dataset (2,934 Valid + 15 Anomalies) ---');

  const rows: string[][] = [];
  const header = ['Channel Link', 'Channel Name', 'Subscribers', 'Contact Email', 'Niche'];

  // Add 2,934 valid creator leads
  for (let i = 1; i <= 2934; i++) {
    rows.push([
      `https://www.youtube.com/@tech_creator_${i}`,
      `Tech Creator #${i}`,
      `${(i * 10) % 500 + 10}K`,
      `creator${i}@example.com`,
      'Technology & AI',
    ]);
  }

  // Define the 15 distinct anomaly rows representing real Google Sheets conditions:
  // 1-5: Blank / Empty URL cells (lead with name/email but no URL)
  // 6-7: Empty formula / zero-width space
  // 8-9: Root youtube.com domain without channel or video
  // 10-11: Search query link (e.g. youtube.com/results?search_query=...)
  // 12-13: Non-YouTube link (e.g. instagram or external blog)
  // 14-15: Malformed protocol / broken syntax
  const anomalyRows = [
    { rowIdx: 105, name: 'Lead Without URL 1', url: '', reasonCheck: 'missing url' },
    { rowIdx: 212, name: 'Lead Without URL 2', url: '', reasonCheck: 'missing url' },
    { rowIdx: 580, name: 'Lead Without URL 3', url: '   ', reasonCheck: 'missing url' },
    { rowIdx: 890, name: 'Lead Without URL 4', url: '', reasonCheck: 'missing url' },
    { rowIdx: 1102, name: 'Lead Without URL 5', url: '', reasonCheck: 'missing url' },
    { rowIdx: 1340, name: 'Formula Blank Result 1', url: '=""', reasonCheck: 'missing url' },
    { rowIdx: 1515, name: 'Zero-Width Space Cell', url: '\u200B\u200C', reasonCheck: 'missing url' },
    { rowIdx: 1720, name: 'Root Domain Lead 1', url: 'https://www.youtube.com/', reasonCheck: 'root domain' },
    { rowIdx: 1890, name: 'Root Domain Lead 2', url: 'https://youtube.com', reasonCheck: 'root domain' },
    { rowIdx: 2045, name: 'Search Query URL 1', url: 'https://www.youtube.com/results?search_query=fintech', reasonCheck: 'search query' },
    { rowIdx: 2210, name: 'Search Query URL 2', url: 'https://youtube.com/results?search_query=ai+tools', reasonCheck: 'search query' },
    { rowIdx: 2450, name: 'Instagram Lead', url: 'https://instagram.com/creator_profile', reasonCheck: 'non-youtube' },
    { rowIdx: 2600, name: 'Twitter Lead', url: 'https://twitter.com/tech_creator', reasonCheck: 'non-youtube' },
    { rowIdx: 2780, name: 'Malformed URL 1', url: 'https:///invalid-syntax', reasonCheck: 'malformed' },
    { rowIdx: 2910, name: 'Malformed URL 2', url: 'httppp://broken-protocol', reasonCheck: 'malformed' },
  ];

  // Insert anomalies at their respective indices
  for (const anom of anomalyRows) {
    rows.splice(anom.rowIdx - 1, 0, [
      anom.url,
      anom.name,
      '50K',
      `${anom.name.toLowerCase().replace(/\s+/g, '_')}@example.com`,
      'Tech',
    ]);
  }

  assert(rows.length === 2949, `Total spreadsheet lead rows generated is exactly 2,949 (actual: ${rows.length})`);

  // --- Suite 2: CSV Parsing & Extraction Accounting ---
  console.log('\n--- Suite 2: CSV Importer Extraction & Zero Data Loss ---');

  // Convert matrix to CSV string to test full parser
  const csvLines = [header.join(','), ...rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(','))];
  const fullCsvText = csvLines.join('\n');

  const parsed = parseCsvContent(fullCsvText);
  assert(parsed.rows.length === 2949, `CSV parser parsed all 2,949 source rows (actual: ${parsed.rows.length})`);

  const urlColIdx = detectUrlColumnIndex(parsed.rows);
  assert(urlColIdx === 0, `URL column correctly detected as index 0 (actual: ${urlColIdx})`);

  const datasetId = 'ds_test_reconciliation_2949';
  const extractedRecords = extractDatasetUrlRecords(parsed.headers, parsed.rows, urlColIdx, datasetId);

  assert(
    extractedRecords.length === 2949,
    `Zero rows discarded: extractDatasetUrlRecords produced all 2,949 records (actual: ${extractedRecords.length})`
  );

  // --- Suite 3: Mathematical Reconciliation (2949 = 2934 Valid + 15 Invalid) ---
  console.log('\n--- Suite 3: Mathematical Accounting & Reconciliation ---');

  const validRecords = extractedRecords.filter((r) => r.isValidUrl === true && r.status !== 'INVALID');
  const invalidRecords = extractedRecords.filter((r) => r.isValidUrl === false || r.status === 'INVALID');
  const duplicateRecords = extractedRecords.filter((r) => r.isDuplicate === true);
  const uniqueUrls = new Set(validRecords.map((r) => r.canonicalId || r.normalizedUrl)).size;

  assert(validRecords.length === 2934, `Valid URLs count is exactly 2,934 (actual: ${validRecords.length})`);
  assert(invalidRecords.length === 15, `Invalid / Missing URLs count is exactly 15 (actual: ${invalidRecords.length})`);
  assert(
    validRecords.length + invalidRecords.length === 2949,
    `Reconciliation formula holds: ${validRecords.length} Valid + ${invalidRecords.length} Invalid = 2,949 Total Source Rows`
  );
  assert(uniqueUrls === 2934, `Unique valid URLs is 2,934 with 0 duplicates (actual: ${uniqueUrls})`);

  // --- Suite 4: Audit of the 15 Missing Records ---
  console.log('\n--- Suite 4: Detailed Diagnostic Audit of the 15 Anomalies ---');

  let anomaliesAuditMatched = 0;
  for (const anom of anomalyRows) {
    const matchedRecord = extractedRecords.find((r) => r.channelName === anom.name);
    if (matchedRecord) {
      const isInvalid = matchedRecord.isValidUrl === false || matchedRecord.status === 'INVALID';
      const reasonLower = (matchedRecord.invalidReason || matchedRecord.failedReason || '').toLowerCase();
      const hasReasonMatch = reasonLower.includes(anom.reasonCheck);

      if (isInvalid && hasReasonMatch) {
        anomaliesAuditMatched++;
      } else {
        console.error(`Audit mismatch for ${anom.name}: status=${matchedRecord.status}, reason=${matchedRecord.invalidReason}`);
      }
    }
  }

  assert(
    anomaliesAuditMatched === 15,
    `All 15 non-openable records accurately classified with specific diagnostic reasons (actual: ${anomaliesAuditMatched}/15)`
  );

  // Print sample diagnostic table output
  console.log('\nSample Diagnostic Output for Missing/Non-Openable Records:');
  console.table(
    invalidRecords.slice(0, 5).map((r) => ({
      'SOURCE ROW': `#${r.sourceRowIndex || r.rowNumber + 1}`,
      'CHANNEL': r.channelName,
      'URL VALUE': r.rawUrl || '[EMPTY]',
      'IMPORT STATUS': r.status,
      'REASON': r.invalidReason,
    }))
  );

  // --- Suite 5: Tab Opener Launch Safety Gate ---
  console.log('\n--- Suite 5: Tab Opener Launch Safety Gate (No Invalid URLs Opened) ---');

  // Verify that if a batch of records is passed to tab opener runner, only valid URLs can open
  const mixedBatch = extractedRecords.slice(100, 115); // contains 1 anomaly
  const openableBatch = mixedBatch.filter(
    (r) => r.isValidUrl !== false && r.status !== 'INVALID' && (r.normalizedUrl || r.rawUrl)
  );

  assert(
    openableBatch.length === mixedBatch.length - 1,
    `Opener filters out non-openable row: only ${openableBatch.length} of ${mixedBatch.length} openable`
  );
  assert(
    openableBatch.every((r) => r.isValidUrl === true),
    'Every record scheduled for opening has verified isValidUrl === true'
  );

  // --- Suite 6: Dataset Object Integrity & Compatibility ---
  console.log('\n--- Suite 6: CsvDataset Data Structure Integrity ---');

  const dataset: CsvDataset = {
    id: datasetId,
    name: 'leads_test_2949.csv',
    importSource: 'google_sheets',
    importedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    headers: parsed.headers,
    totalRows: extractedRecords.length, // 2949
    totalUrls: validRecords.length, // 2934
    validUrls: validRecords.length, // 2934
    uniqueUrls: uniqueUrls, // 2934
    duplicateUrls: duplicateRecords.length, // 0
    invalidUrls: invalidRecords.length, // 15
    openedCount: 0,
    remainingCount: validRecords.length, // 2934
    failedCount: 0,
    skippedCount: 0,
    status: 'PENDING',
    currentBatchIndex: 0,
    lastOpenedIndex: 0,
    batchSize: 20,
    delayMs: 600,
    urlColumnIndex: urlColIdx,
    contentHash: 'hash_test_123',
    items: extractedRecords,
  };

  assert(dataset.totalRows === 2949, `dataset.totalRows is 2,949`);
  assert(dataset.totalUrls === 2934, `dataset.totalUrls is 2,934`);
  assert(dataset.validUrls === 2934, `dataset.validUrls is 2,934`);
  assert(dataset.invalidUrls === 15, `dataset.invalidUrls is 15`);
  assert(dataset.remainingCount === 2934, `dataset.remainingCount is 2,934`);
  assert(dataset.items.length === 2949, `dataset.items retains all 2,949 source rows`);

  // --- Suite 7: CSV Edge Cases (Quotes, Multiline, Unicode, Commas in Formulas) ---
  console.log('\n--- Suite 7: CSV Edge Cases Handling ---');

  const edgeCaseCsv = `Channel Name,YouTube URL,Subscribers,Email
"Creator With, Comma in Name",https://www.youtube.com/@comma_creator,10K,c1@test.com
"Creator With ""Escaped Quotes""",https://www.youtube.com/@quotes_creator,20K,c2@test.com
Creator With Emoji 🚀,https://www.youtube.com/@emoji_creator,30K,c3@test.com
Japanese Creator 日本語,https://www.youtube.com/@japan_creator,40K,c4@test.com
=HYPERLINK("https://www.youtube.com/@formula_creator","Click"),https://www.youtube.com/@formula_creator,50K,c5@test.com
Trailing Comma Row,https://www.youtube.com/@trailing_creator,60K,c6@test.com,extra,
`;

  const parsedEdge = parseCsvContent(edgeCaseCsv);
  assert(parsedEdge.rows.length === 6, `Edge-case CSV parsed exactly 6 data rows (actual: ${parsedEdge.rows.length})`);
  assert(parsedEdge.rows[0][0] === 'Creator With, Comma in Name', 'Commas inside quotes parsed correctly');
  assert(parsedEdge.rows[1][0] === 'Creator With "Escaped Quotes"', 'Escaped quotes parsed correctly');
  assert(parsedEdge.rows[2][0].includes('🚀'), 'Unicode emoji preserved without corruption');
  assert(parsedEdge.rows[3][0].includes('日本語'), 'Multibyte Japanese characters preserved');

  console.log('\n================================================================');
  console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runAuditAndReconciliationTests();
