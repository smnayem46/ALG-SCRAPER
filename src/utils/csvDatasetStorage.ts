import { CsvDataset, CsvDatasetUrlRecord, CsvUrlStatus, CsvDatasetSummary } from '../types';

const CSV_STORAGE_KEY = 'yt_scraper_csv_datasets_v2';

// ---------------------------------------------------------------------------
// LocalStorage Fallback Handlers
// ---------------------------------------------------------------------------
function getLocalDatasets(): CsvDataset[] {
  try {
    const raw = localStorage.getItem(CSV_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('Error reading CSV datasets from localStorage:', err);
    return [];
  }
}

function saveLocalDatasets(datasets: CsvDataset[]) {
  try {
    localStorage.setItem(CSV_STORAGE_KEY, JSON.stringify(datasets));
  } catch (err) {
    console.warn('Error saving CSV datasets to localStorage (quota may be exceeded):', err);
  }
}

// ---------------------------------------------------------------------------
// API & Storage Operations
// ---------------------------------------------------------------------------

/**
 * Fetch all saved CSV datasets (from backend API with localStorage fallback)
 */
export async function fetchCsvDatasets(): Promise<CsvDataset[]> {
  try {
    const res = await fetch('/api/csv-datasets');
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.datasets)) {
        // Sync local cache
        saveLocalDatasets(data.datasets);
        return data.datasets;
      }
    }
  } catch (err) {
    console.warn('Backend /api/csv-datasets unreachable, using local storage cache:', err);
  }

  return getLocalDatasets();
}

/**
 * Fetch full dataset by ID
 */
export async function fetchCsvDatasetById(id: string): Promise<CsvDataset | null> {
  try {
    const res = await fetch(`/api/csv-datasets/${encodeURIComponent(id)}`);
    if (res.ok) {
      const data = await res.json();
      if (data.success && data.dataset) {
        return data.dataset;
      }
    }
  } catch (err) {
    console.warn(`Error fetching dataset ${id} from server:`, err);
  }

  const local = getLocalDatasets();
  return local.find((d) => d.id === id) || null;
}

/**
 * Check if a dataset with the same name, contentHash or matching URLs already exists (Requirement 3)
 */
export async function checkDuplicateDataset(
  name: string,
  contentHash: string,
  sampleUrls: string[] = []
): Promise<{ exists: boolean; existingDataset?: CsvDataset }> {
  // 1. Check local first for instant feedback
  const localList = getLocalDatasets();
  const localHit = localList.find(
    (d) =>
      d.contentHash === contentHash ||
      d.name.toLowerCase() === name.toLowerCase() ||
      (sampleUrls.length > 0 &&
        d.items.slice(0, 5).some((item) => sampleUrls.includes(item.rawUrl) || sampleUrls.includes(item.normalizedUrl)))
  );

  if (localHit) {
    return { exists: true, existingDataset: localHit };
  }

  // 2. Check server
  try {
    const res = await fetch('/api/csv-datasets/check-duplicate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, contentHash, sampleUrls }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.exists && data.existingDataset) {
        return { exists: true, existingDataset: data.existingDataset };
      }
    }
  } catch (err) {
    console.warn('Error checking duplicate dataset on server:', err);
  }

  return { exists: false };
}

/**
 * Save or Update a CSV Dataset (Create, Merge or Replace)
 */
export async function saveOrUpdateCsvDataset(
  dataset: CsvDataset,
  mode: 'create' | 'merge' | 'replace' = 'create'
): Promise<CsvDataset> {
  const now = new Date().toISOString();
  let preparedDataset: CsvDataset = { ...dataset, updatedAt: now };

  // If merge mode is requested, merge new items into existing dataset
  if (mode === 'merge') {
    const local = getLocalDatasets();
    const existing = local.find((d) => d.id === dataset.id || d.name.toLowerCase() === dataset.name.toLowerCase());
    if (existing) {
      const existingCanonicals = new Set(existing.items.map((it) => it.canonicalId || it.normalizedUrl));
      const newItemsToAdd = dataset.items.filter((it) => !existingCanonicals.has(it.canonicalId || it.normalizedUrl));
      
      // re-index rows
      const combinedItems = [...existing.items];
      newItemsToAdd.forEach((it, idx) => {
        combinedItems.push({
          ...it,
          rowNumber: existing.items.length + idx + 1,
        });
      });

      const openedCount = combinedItems.filter((i) => i.status === 'OPENED').length;
      const failedCount = combinedItems.filter((i) => i.status === 'FAILED').length;
      const skippedCount = combinedItems.filter((i) => i.status === 'SKIPPED').length;
      const remainingCount = combinedItems.length - (openedCount + failedCount + skippedCount);

      preparedDataset = {
        ...existing,
        updatedAt: now,
        totalRows: combinedItems.length,
        totalUrls: combinedItems.length,
        validUrls: combinedItems.length,
        openedCount,
        failedCount,
        skippedCount,
        remainingCount,
        status: remainingCount === 0 ? 'COMPLETED' : openedCount > 0 ? 'IN_PROGRESS' : 'PENDING',
        items: combinedItems,
      };
    }
  }

  // Calculate counts accurately
  const opened = preparedDataset.items.filter((i) => i.status === 'OPENED').length;
  const failed = preparedDataset.items.filter((i) => i.status === 'FAILED').length;
  const skipped = preparedDataset.items.filter((i) => i.status === 'SKIPPED').length;
  const invalid = preparedDataset.items.filter((i) => i.status === 'INVALID' || i.isValidUrl === false).length;
  const valid = preparedDataset.items.length - invalid;
  const duplicates = preparedDataset.items.filter((i) => i.isDuplicate === true).length;
  const unique = valid - duplicates;

  // Real subscriber threshold accounting
  const under1k = preparedDataset.items.filter((i) => !i.isDuplicate && (i.isValidUrl !== false && i.status !== 'INVALID') && i.subscriberStatus === 'BELOW_THRESHOLD').length;
  const unknownSubs = preparedDataset.items.filter((i) => !i.isDuplicate && (i.isValidUrl !== false && i.status !== 'INVALID') && i.subscriberStatus === 'UNKNOWN').length;
  const qualified = preparedDataset.items.filter((i) => !i.isDuplicate && (i.isValidUrl !== false && i.status !== 'INVALID') && i.subscriberStatus === 'QUALIFIED').length;
  const openable = qualified;
  const remaining = preparedDataset.items.filter((i) => !i.isDuplicate && (i.isValidUrl !== false && i.status !== 'INVALID') && i.subscriberStatus === 'QUALIFIED' && i.status === 'PENDING').length;

  preparedDataset.totalRows = preparedDataset.totalRows || preparedDataset.items.length;
  preparedDataset.totalUrls = valid;
  preparedDataset.validUrls = valid;
  preparedDataset.uniqueUrls = unique;
  preparedDataset.duplicateUrls = duplicates;
  preparedDataset.invalidUrls = invalid;
  preparedDataset.under1kSubsCount = under1k;
  preparedDataset.unknownSubsCount = unknownSubs;
  preparedDataset.qualifiedSubsCount = qualified;
  preparedDataset.openableCount = openable;
  preparedDataset.openedCount = opened;
  preparedDataset.failedCount = failed;
  preparedDataset.skippedCount = skipped;
  preparedDataset.remainingCount = remaining;
  preparedDataset.status = remaining === 0 ? 'COMPLETED' : opened > 0 ? 'IN_PROGRESS' : 'PENDING';

  // 1. Update local storage cache immediately
  const localList = getLocalDatasets();
  const idx = localList.findIndex((d) => d.id === preparedDataset.id);
  if (idx >= 0) {
    localList[idx] = preparedDataset;
  } else {
    localList.unshift(preparedDataset);
  }
  saveLocalDatasets(localList);

  // 2. Sync to backend API
  try {
    const res = await fetch('/api/csv-datasets/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataset: preparedDataset, mode }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && data.dataset) {
        return data.dataset;
      }
    }
  } catch (err) {
    console.warn('Failed to sync dataset to server, cached in localStorage:', err);
  }

  return preparedDataset;
}

/**
 * Update multiple URL statuses in real-time as tabs are opened or skipped
 */
export async function updateCsvUrlStatuses(
  datasetId: string,
  updates: { id: string; status: CsvUrlStatus; openedAt?: string | null; failedReason?: string | null }[]
): Promise<CsvDataset | null> {
  const updateMap = new Map(updates.map((u) => [u.id, u]));

  // Update locally first
  const localList = getLocalDatasets();
  const dataset = localList.find((d) => d.id === datasetId);
  if (!dataset) return null;

  dataset.items = dataset.items.map((item) => {
    if (updateMap.has(item.id)) {
      const u = updateMap.get(item.id)!;
      return {
        ...item,
        status: u.status,
        openedAt: u.openedAt !== undefined ? u.openedAt : item.openedAt,
        failedReason: u.failedReason !== undefined ? u.failedReason : item.failedReason,
      };
    }
    return item;
  });

  const opened = dataset.items.filter((i) => i.status === 'OPENED').length;
  const failed = dataset.items.filter((i) => i.status === 'FAILED').length;
  const skipped = dataset.items.filter((i) => i.status === 'SKIPPED').length;
  const invalid = dataset.items.filter((i) => i.status === 'INVALID' || i.isValidUrl === false).length;
  const valid = dataset.items.length - invalid;
  const duplicates = dataset.items.filter((i) => i.isDuplicate === true).length;
  const unique = valid - duplicates;

  const under1k = dataset.items.filter((i) => !i.isDuplicate && (i.isValidUrl !== false && i.status !== 'INVALID') && i.subscriberStatus === 'BELOW_THRESHOLD').length;
  const unknownSubs = dataset.items.filter((i) => !i.isDuplicate && (i.isValidUrl !== false && i.status !== 'INVALID') && i.subscriberStatus === 'UNKNOWN').length;
  const qualified = dataset.items.filter((i) => !i.isDuplicate && (i.isValidUrl !== false && i.status !== 'INVALID') && i.subscriberStatus === 'QUALIFIED').length;
  const openable = qualified;
  const remaining = dataset.items.filter((i) => !i.isDuplicate && (i.isValidUrl !== false && i.status !== 'INVALID') && i.subscriberStatus === 'QUALIFIED' && i.status === 'PENDING').length;

  dataset.totalRows = dataset.totalRows || dataset.items.length;
  dataset.totalUrls = valid;
  dataset.validUrls = valid;
  dataset.uniqueUrls = unique;
  dataset.duplicateUrls = duplicates;
  dataset.invalidUrls = invalid;
  dataset.under1kSubsCount = under1k;
  dataset.unknownSubsCount = unknownSubs;
  dataset.qualifiedSubsCount = qualified;
  dataset.openableCount = openable;
  dataset.openedCount = opened;
  dataset.failedCount = failed;
  dataset.skippedCount = skipped;
  dataset.remainingCount = remaining;
  dataset.status = remaining === 0 ? 'COMPLETED' : opened > 0 ? 'IN_PROGRESS' : 'PENDING';
  dataset.updatedAt = new Date().toISOString();

  saveLocalDatasets(localList);

  // Sync to server
  try {
    fetch(`/api/csv-datasets/${encodeURIComponent(datasetId)}/update-urls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates }),
    }).catch((err) => console.warn('Error syncing url updates to server:', err));
  } catch (err) {
    console.warn('Error sending url updates to server:', err);
  }

  return dataset;
}

/**
 * Update batch progress (current batch index, last opened index)
 */
export async function updateCsvBatchProgress(
  datasetId: string,
  currentBatchIndex: number,
  lastOpenedIndex?: number,
  batchSize?: number,
  delayMs?: number
): Promise<CsvDataset | null> {
  const localList = getLocalDatasets();
  const dataset = localList.find((d) => d.id === datasetId);
  if (!dataset) return null;

  dataset.currentBatchIndex = currentBatchIndex;
  if (lastOpenedIndex !== undefined) dataset.lastOpenedIndex = lastOpenedIndex;
  if (batchSize !== undefined) dataset.batchSize = batchSize;
  if (delayMs !== undefined) dataset.delayMs = delayMs;
  dataset.updatedAt = new Date().toISOString();

  saveLocalDatasets(localList);

  try {
    fetch(`/api/csv-datasets/${encodeURIComponent(datasetId)}/update-batch-progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentBatchIndex, lastOpenedIndex, batchSize, delayMs }),
    }).catch(() => {});
  } catch {}

  return dataset;
}

/**
 * Restart Dataset: Reset all URL statuses to PENDING (Requirement 8)
 */
export async function restartCsvDataset(datasetId: string): Promise<CsvDataset | null> {
  const localList = getLocalDatasets();
  const dataset = localList.find((d) => d.id === datasetId);
  if (!dataset) return null;

  dataset.items = dataset.items.map((it) => ({
    ...it,
    status: 'PENDING',
    openedAt: null,
    failedReason: null,
  }));

  dataset.openedCount = 0;
  dataset.failedCount = 0;
  dataset.skippedCount = 0;
  dataset.remainingCount = dataset.items.length;
  dataset.status = 'PENDING';
  dataset.currentBatchIndex = 0;
  dataset.lastOpenedIndex = 0;
  dataset.updatedAt = new Date().toISOString();

  saveLocalDatasets(localList);

  try {
    const res = await fetch(`/api/csv-datasets/${encodeURIComponent(datasetId)}/restart`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && data.dataset) return data.dataset;
    }
  } catch (err) {
    console.warn('Error restarting dataset on server:', err);
  }

  return dataset;
}

/**
 * Delete Dataset permanently (Requirement 8)
 */
export async function deleteCsvDataset(datasetId: string): Promise<boolean> {
  const localList = getLocalDatasets().filter((d) => d.id !== datasetId);
  saveLocalDatasets(localList);

  try {
    await fetch(`/api/csv-datasets/${encodeURIComponent(datasetId)}`, {
      method: 'DELETE',
    });
  } catch (err) {
    console.warn('Error deleting dataset on server:', err);
  }

  return true;
}

/**
 * Link dataset items with verified scraping leads (Requirement 10)
 */
export async function syncCsvDatasetWithLeads(datasetId: string): Promise<CsvDataset | null> {
  try {
    const res = await fetch(`/api/csv-datasets/${encodeURIComponent(datasetId)}/sync-leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && data.dataset) {
        const localList = getLocalDatasets();
        const idx = localList.findIndex((d) => d.id === datasetId);
        if (idx >= 0) {
          localList[idx] = data.dataset;
          saveLocalDatasets(localList);
        }
        return data.dataset;
      }
    }
  } catch (err) {
    console.warn('Error syncing dataset with leads on server:', err);
  }

  return fetchCsvDatasetById(datasetId);
}
