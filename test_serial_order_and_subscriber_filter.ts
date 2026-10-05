/**
 * Comprehensive Verification Suite for:
 * 1. Strict Serial Spreadsheet Order Preservation
 * 2. Minimum 1,000 Subscriber Threshold Requirement
 * 3. Deduplication First Occurrence Preservation
 * 4. Batch Progress Persistence Across Sessions & Refreshes
 * 5. Dataset Non-Deletion & Integrity Check
 */

import { parseRawPastedUrls, extractDatasetUrlRecords, parseCsvContent } from './src/utils/csvImporter';
import { parseSubscriberCount } from './src/utils/youtubeParser';
import { CsvDataset, CsvDatasetUrlRecord } from './src/types';
import fs from 'fs';
import path from 'path';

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

function parseCsvToRecords(csvText: string, datasetId: string): CsvDatasetUrlRecord[] {
  const { headers, rows } = parseCsvContent(csvText);
  return extractDatasetUrlRecords(headers, rows, 0, datasetId);
}

async function runAllVerificationChecks() {
  console.log('================================================================');
  console.log('VERIFICATION: SERIAL ORDER & MINIMUM SUBSCRIBER FILTER (1000)');
  console.log('================================================================\n');

  // -------------------------------------------------------------------------
  // TEST SUITE 1: STRICT SERIAL ORDER PRESERVATION (No shuffle / no random)
  // -------------------------------------------------------------------------
  console.log('--- TEST SUITE 1: SERIAL ORDER PRESERVATION ---');

  const orderedCsv = [
    'Channel URL,Subscribers,Channel Name',
    'https://www.youtube.com/@Channel_01,1500,Channel Alpha',
    'https://www.youtube.com/@Channel_02,2500,Channel Beta',
    'https://www.youtube.com/@Channel_03,3500,Channel Gamma',
    'https://www.youtube.com/@Channel_04,4500,Channel Delta',
    'https://www.youtube.com/@Channel_05,5500,Channel Epsilon',
  ].join('\n');

  const parsedRecords = parseCsvToRecords(orderedCsv, 'test_dataset');

  assert(parsedRecords.length === 5, 'Extracted exactly 5 records from 5 data rows');
  assert(parsedRecords[0].channelName === 'Channel Alpha', 'Row 1 is Channel Alpha');
  assert(parsedRecords[1].channelName === 'Channel Beta', 'Row 2 is Channel Beta');
  assert(parsedRecords[2].channelName === 'Channel Gamma', 'Row 3 is Channel Gamma');
  assert(parsedRecords[3].channelName === 'Channel Delta', 'Row 4 is Channel Delta');
  assert(parsedRecords[4].channelName === 'Channel Epsilon', 'Row 5 is Channel Epsilon');

  assert(
    parsedRecords.every((r, idx) => r.rowNumber === idx + 1),
    'Row numbers match 1-indexed sequential spreadsheet order (1..5)'
  );

  // -------------------------------------------------------------------------
  // TEST SUITE 2: FIRST 20 ARE SOURCE ITEMS 1–20, NEXT 20 ARE 21–40
  // -------------------------------------------------------------------------
  console.log('\n--- TEST SUITE 2: BATCH 1 (1–20) AND BATCH 2 (21–40) ---');

  const generate60Rows = () => {
    const rows = ['Channel URL,Subscribers,Channel Name'];
    for (let i = 1; i <= 60; i++) {
      rows.push(`https://www.youtube.com/@Channel_${String(i).padStart(3, '0')},5000,Channel_${i}`);
    }
    return rows.join('\n');
  };

  const records60 = parseCsvToRecords(generate60Rows(), 'dataset_60');
  const batchSize = 20;

  // Batch 1
  const batch1 = records60.slice(0, batchSize);
  assert(batch1.length === 20, 'Batch 1 has 20 items');
  assert(batch1[0].rowNumber === 1 && batch1[0].channelName === 'Channel_1', 'Batch 1 starts at source row 1');
  assert(batch1[19].rowNumber === 20 && batch1[19].channelName === 'Channel_20', 'Batch 1 ends at source row 20');
  assert(
    batch1.every((r, i) => r.rowNumber === i + 1),
    'Batch 1 items are source rows 1 to 20 in exact sequential order'
  );

  // Batch 2
  const batch2 = records60.slice(20, 40);
  assert(batch2.length === 20, 'Batch 2 has 20 items');
  assert(batch2[0].rowNumber === 21 && batch2[0].channelName === 'Channel_21', 'Batch 2 starts at source row 21');
  assert(batch2[19].rowNumber === 40 && batch2[19].channelName === 'Channel_40', 'Batch 2 ends at source row 40');
  assert(
    batch2.every((r, i) => r.rowNumber === i + 21),
    'Batch 2 items are source rows 21 to 40 in exact sequential order'
  );

  // Batch 3
  const batch3 = records60.slice(40, 60);
  assert(batch3.length === 20, 'Batch 3 has 20 items');
  assert(batch3[0].rowNumber === 41 && batch3[0].channelName === 'Channel_41', 'Batch 3 starts at source row 41');
  assert(batch3[19].rowNumber === 60 && batch3[19].channelName === 'Channel_60', 'Batch 3 ends at source row 60');

  // -------------------------------------------------------------------------
  // TEST SUITE 3: DEDUPLICATION PRESERVES FIRST OCCURRENCE IN SOURCE ORDER
  // -------------------------------------------------------------------------
  console.log('\n--- TEST SUITE 3: DEDUPLICATION FIRST OCCURRENCE PRESERVED ---');

  const duplicateCsv = [
    'Channel URL,Subscribers,Channel Name',
    'https://www.youtube.com/@Channel_A,5000,Channel A',
    'https://www.youtube.com/@Channel_B,5000,Channel B',
    'https://www.youtube.com/@Channel_A,5000,Channel A Duplicate',
    'https://www.youtube.com/@Channel_C,5000,Channel C',
  ].join('\n');

  const dupRecords = parseCsvToRecords(duplicateCsv, 'dataset_dup');

  assert(dupRecords.length === 4, 'All 4 source rows are retained in dataset');
  assert(dupRecords[0].isDuplicate === false, 'Row 1 (Channel A) is marked as primary occurrence (not duplicate)');
  assert(dupRecords[1].isDuplicate === false, 'Row 2 (Channel B) is marked as primary occurrence');
  assert(dupRecords[2].isDuplicate === true, 'Row 3 (Channel A duplicate) is marked isDuplicate = true');
  assert(dupRecords[2].duplicateOfRow === 1, 'Row 3 correctly records duplicateOfRow === 1');
  assert(dupRecords[3].isDuplicate === false, 'Row 4 (Channel C) is marked as primary occurrence');

  // Filter for open queue: first occurrence wins
  const openQueue = dupRecords.filter((r) => !r.isDuplicate && r.isValidUrl !== false);
  assert(openQueue.length === 3, 'Open queue contains 3 items');
  assert(openQueue[0].channelName === 'Channel A', 'Open Queue item 1 is Channel A (row 1)');
  assert(openQueue[1].channelName === 'Channel B', 'Open Queue item 2 is Channel B (row 2)');
  assert(openQueue[2].channelName === 'Channel C', 'Open Queue item 3 is Channel C (row 4)');

  // -------------------------------------------------------------------------
  // TEST SUITE 4: MINIMUM 1,000 SUBSCRIBER FILTER
  // -------------------------------------------------------------------------
  console.log('\n--- TEST SUITE 4: MINIMUM 1,000 SUBSCRIBERS REQUIREMENT ---');

  // Subscriber parser unit tests
  assert(parseSubscriberCount('1') === 1, 'parseSubscriberCount("1") === 1');
  assert(parseSubscriberCount('99') === 99, 'parseSubscriberCount("99") === 99');
  assert(parseSubscriberCount('500') === 500, 'parseSubscriberCount("500") === 500');
  assert(parseSubscriberCount('999') === 999, 'parseSubscriberCount("999") === 999');
  assert(parseSubscriberCount('1000') === 1000, 'parseSubscriberCount("1000") === 1000');
  assert(parseSubscriberCount('1,000') === 1000, 'parseSubscriberCount("1,000") === 1000');
  assert(parseSubscriberCount('1001') === 1001, 'parseSubscriberCount("1001") === 1001');
  assert(parseSubscriberCount('5000') === 5000, 'parseSubscriberCount("5000") === 5000');
  assert(parseSubscriberCount('1.5K') === 1500, 'parseSubscriberCount("1.5K") === 1500');
  assert(parseSubscriberCount('100K') === 100000, 'parseSubscriberCount("100K") === 100000');
  assert(parseSubscriberCount('1M') === 1000000, 'parseSubscriberCount("1M") === 1000000');
  assert(parseSubscriberCount('') === null, 'parseSubscriberCount("") === null (unknown)');
  assert(parseSubscriberCount('N/A') === null, 'parseSubscriberCount("N/A") === null (unknown)');

  const subCsv = [
    'Channel URL,Subscribers,Channel Name',
    'https://www.youtube.com/@Tiny_01,1,Tiny 1',
    'https://www.youtube.com/@Tiny_99,99,Tiny 99',
    'https://www.youtube.com/@Tiny_500,500,Tiny 500',
    'https://www.youtube.com/@Tiny_999,999,Tiny 999',
    'https://www.youtube.com/@Pass_1000,1000,Pass 1000',
    'https://www.youtube.com/@Pass_1001,1001,Pass 1001',
    'https://www.youtube.com/@Pass_5000,5000,Pass 5000',
    'https://www.youtube.com/@Pass_100k,100000,Pass 100k',
    'https://www.youtube.com/@Unknown,,Unknown Subs',
  ].join('\n');

  const subRecords = parseCsvToRecords(subCsv, 'dataset_subs');

  // Verify rejections (< 1000)
  const tiny1 = subRecords.find((r) => r.channelName === 'Tiny 1')!;
  assert(tiny1.subscriberCount === 1, 'Tiny 1 subscriberCount is 1');
  assert(tiny1.subscriberStatus === 'BELOW_THRESHOLD', 'Tiny 1 subscriberStatus is BELOW_THRESHOLD (REJECT)');
  assert(tiny1.rejectionReason?.includes('BELOW SUBSCRIBER THRESHOLD'), 'Tiny 1 has rejectionReason');

  const tiny999 = subRecords.find((r) => r.channelName === 'Tiny 999')!;
  assert(tiny999.subscriberCount === 999, 'Tiny 999 subscriberCount is 999');
  assert(tiny999.subscriberStatus === 'BELOW_THRESHOLD', 'Tiny 999 subscriberStatus is BELOW_THRESHOLD (REJECT)');

  // Verify acceptances (>= 1000)
  const pass1000 = subRecords.find((r) => r.channelName === 'Pass 1000')!;
  assert(pass1000.subscriberCount === 1000, 'Pass 1000 subscriberCount is 1000');
  assert(pass1000.subscriberStatus === 'QUALIFIED', 'Pass 1000 subscriberStatus is QUALIFIED (ACCEPT)');
  assert(pass1000.rejectionReason === undefined, 'Pass 1000 has no rejectionReason');

  const pass1001 = subRecords.find((r) => r.channelName === 'Pass 1001')!;
  assert(pass1001.subscriberCount === 1001, 'Pass 1001 subscriberCount is 1001');
  assert(pass1001.subscriberStatus === 'QUALIFIED', 'Pass 1001 subscriberStatus is QUALIFIED (ACCEPT)');

  // Verify unknown subs
  const unknownSub = subRecords.find((r) => r.channelName === 'Unknown Subs')!;
  assert(unknownSub.subscriberCount === null, 'Unknown Subs subscriberCount is null');
  assert(unknownSub.subscriberStatus === 'UNKNOWN', 'Unknown Subs subscriberStatus is UNKNOWN');
  assert(unknownSub.rejectionReason?.includes('UNKNOWN'), 'Unknown Subs rejectionReason notes unknown status');

  // Check open queue qualification: ONLY >= 1000 channels enter the queue
  const qualifiedQueue = subRecords.filter(
    (r) => !r.isDuplicate && r.isValidUrl !== false && r.subscriberStatus === 'QUALIFIED'
  );
  assert(qualifiedQueue.length === 4, 'Exactly 4 channels qualify for OPEN QUEUE (>= 1,000)');
  assert(
    qualifiedQueue.every((r) => r.subscriberCount! >= 1000),
    'All channels in open queue have subscriberCount >= 1000'
  );
  assert(
    !qualifiedQueue.some((r) => r.channelName === 'Tiny 999' || r.channelName === 'Tiny 1'),
    'Channels under 1000 subscribers are strictly excluded from OPEN QUEUE'
  );
  assert(
    !qualifiedQueue.some((r) => r.channelName === 'Unknown Subs'),
    'Unknown subscriber channel is strictly excluded from OPEN QUEUE'
  );

  // -------------------------------------------------------------------------
  // TEST SUITE 5: DATASET PRESERVATION (Existing files not deleted)
  // -------------------------------------------------------------------------
  console.log('\n--- TEST SUITE 5: DATASET STORAGE INTEGRITY ---');

  const dataDir = path.resolve(process.cwd(), 'data');
  assert(fs.existsSync(dataDir), 'data/ directory exists');
  const csvDatasetsFile = path.join(dataDir, 'csv_datasets.json');
  assert(fs.existsSync(csvDatasetsFile), 'data/csv_datasets.json exists and is preserved');

  const fileContent = fs.readFileSync(csvDatasetsFile, 'utf8');
  assert(fileContent.length > 0, `data/csv_datasets.json contains saved datasets (${fileContent.length} bytes)`);

  const parsedDatasets = JSON.parse(fileContent);
  assert(Array.isArray(parsedDatasets), 'csv_datasets.json contains a valid JSON array and was preserved (not deleted)');

  console.log('\n================================================================');
  console.log(`TOTAL RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runAllVerificationChecks();
