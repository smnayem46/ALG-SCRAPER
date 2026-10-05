import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  FileText,
  Upload,
  ExternalLink,
  Play,
  Pause,
  Copy,
  Check,
  AlertCircle,
  AlertTriangle,
  HelpCircle,
  X,
  Sparkles,
  Layers,
  Settings2,
  Trash2,
  Table,
  CheckCircle2,
  Eye,
  Globe,
  ArrowRight,
  ArrowLeft,
  Download,
  RotateCcw,
  Plus,
  Link,
  FileSpreadsheet,
  Clock,
  Search,
  Filter,
  CheckSquare,
  Square,
  ShieldCheck,
  Award,
} from 'lucide-react';
import { YouTubeVideo, CsvDataset, CsvDatasetUrlRecord, CsvUrlStatus } from '../types';
import {
  fetchCsvDatasets,
  fetchCsvDatasetById,
  saveOrUpdateCsvDataset,
  updateCsvUrlStatuses,
  updateCsvBatchProgress,
  restartCsvDataset,
  deleteCsvDataset,
  syncCsvDatasetWithLeads,
} from '../utils/csvDatasetStorage';
import { CsvImportModal } from './CsvImportModal';
import { CsvDuplicateModal } from './CsvDuplicateModal';
import { CsvDiagnosticsModal } from './CsvDiagnosticsModal';

interface CsvTabOpenerSectionProps {
  onImportToWorkspace?: (videos: YouTubeVideo[]) => void;
  onNavigateToWorkspaceLead?: (leadId: string) => void;
}

export const CsvTabOpenerSection: React.FC<CsvTabOpenerSectionProps> = ({
  onImportToWorkspace,
  onNavigateToWorkspaceLead,
}) => {
  // Datasets List State
  const [datasets, setDatasets] = useState<CsvDataset[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [activeDataset, setActiveDataset] = useState<CsvDataset | null>(null);
  const [isLoadingDatasets, setIsLoadingDatasets] = useState<boolean>(true);

  // Modals State
  const [isImportModalOpen, setIsImportModalOpen] = useState<boolean>(false);
  const [isDuplicateModalOpen, setIsDuplicateModalOpen] = useState<boolean>(false);
  const [isDiagnosticModalOpen, setIsDiagnosticModalOpen] = useState<boolean>(false);
  const [pendingImportDataset, setPendingImportDataset] = useState<CsvDataset | null>(null);
  const [existingDuplicateDataset, setExistingDuplicateDataset] = useState<CsvDataset | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [restartConfirmId, setRestartConfirmId] = useState<string | null>(null);

  // Tab Opener Config State
  const [batchSize, setBatchSize] = useState<number>(20);
  const [delayMs, setDelayMs] = useState<number>(600);
  const [currentBatchIndex, setCurrentBatchIndex] = useState<number>(0);
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<string>>(new Set());

  // Execution & Live Opening State
  const [isOpening, setIsOpening] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const isPausedRef = useRef<boolean>(false);
  const isOpeningRef = useRef<boolean>(false);

  const [openingCurrentUrl, setOpeningCurrentUrl] = useState<string>('');
  const [openingCurrentIndex, setOpeningCurrentIndex] = useState<number>(0);
  const [openingTotalInBatch, setOpeningTotalInBatch] = useState<number>(0);

  const [popupBlockedAlert, setPopupBlockedAlert] = useState<boolean>(false);
  const [copiedStatus, setCopiedStatus] = useState<boolean>(false);
  const [notificationMsg, setNotificationMsg] = useState<{ text: string; type: 'success' | 'info' | 'error' } | null>(null);

  // Minimum Subscriber Requirement State (Part 2: Min 1,000 threshold)
  const [minSubsFilterActive, setMinSubsFilterActive] = useState<boolean>(true);
  const [isResolvingSubs, setIsResolvingSubs] = useState<boolean>(false);

  // Detail View Filters & Search
  const [statusFilter, setStatusFilter] = useState<
    'OPENABLE' | 'SOURCE_ROWS' | 'PENDING' | 'OPENED' | 'FAILED' | 'SKIPPED' | 'UNDER_1000' | 'UNKNOWN_SUBS' | 'DUPLICATES' | 'INVALID' | 'LEADS'
  >('OPENABLE');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Complete Dataset Accounting Metrics (mathematically reconciles rows vs openable URLs)
  const totalSourceRows = activeDataset ? activeDataset.totalRows || activeDataset.items.length : 0;
  const invalidRecordsList = useMemo(() => {
    if (!activeDataset) return [];
    return activeDataset.items.filter((it) => it.isValidUrl === false || it.status === 'INVALID');
  }, [activeDataset]);
  const invalidUrlsCount = invalidRecordsList.length;

  const validRecordsList = useMemo(() => {
    if (!activeDataset) return [];
    return activeDataset.items.filter((it) => it.isValidUrl !== false && it.status !== 'INVALID');
  }, [activeDataset]);
  const validUrlsCount = validRecordsList.length;

  const duplicateRecordsList = useMemo(() => {
    if (!activeDataset) return [];
    return activeDataset.items.filter((it) => it.isDuplicate === true);
  }, [activeDataset]);
  const duplicateUrlsCount = duplicateRecordsList.length;

  const uniqueUrlsCount = Math.max(0, validUrlsCount - duplicateUrlsCount);

  // Under 1,000 subscribers (< 1,000)
  const under1kRecordsList = useMemo(() => {
    if (!activeDataset) return [];
    return activeDataset.items.filter(
      (it) => it.isValidUrl !== false && it.status !== 'INVALID' && !it.isDuplicate && (
        it.subscriberStatus === 'BELOW_THRESHOLD' ||
        (typeof it.subscriberCount === 'number' && it.subscriberCount < 1000)
      )
    );
  }, [activeDataset]);
  const under1kSubsCount = under1kRecordsList.length;

  // Unknown / unverified subscribers
  const unknownSubsRecordsList = useMemo(() => {
    if (!activeDataset) return [];
    return activeDataset.items.filter(
      (it) => it.isValidUrl !== false && it.status !== 'INVALID' && !it.isDuplicate && (
        it.subscriberStatus === 'UNKNOWN' ||
        it.subscriberCount === null ||
        it.subscriberCount === undefined
      ) && it.subscriberStatus !== 'BELOW_THRESHOLD'
    );
  }, [activeDataset]);
  const unknownSubsCount = unknownSubsRecordsList.length;

  // Authoritative Qualified OPEN QUEUE (Pipeline: Source Order -> Valid URL -> Subscriber Threshold >= 1000 -> Deduplicate First Occurrence)
  const openQueue = useMemo(() => {
    if (!activeDataset) return [];
    return activeDataset.items.filter((it) => {
      // 1. Must be valid YouTube URL
      if (it.isValidUrl === false || it.status === 'INVALID' || !(it.normalizedUrl || it.rawUrl)) return false;
      // 2. First occurrence wins: duplicates do not enter open queue
      if (it.isDuplicate) return false;
      // 3. Minimum subscriber requirement: >= 1,000 subscribers
      if (minSubsFilterActive) {
        if (typeof it.subscriberCount === 'number') {
          if (it.subscriberCount < 1000) return false;
        } else if (it.subscriberStatus !== 'QUALIFIED') {
          return false;
        }
      }
      return true;
    });
  }, [activeDataset, minSubsFilterActive]);

  const openableChannelsCount = openQueue.length;
  const openedInQueueCount = openQueue.filter((it) => it.status === 'OPENED').length;
  const remainingInQueueCount = openQueue.filter((it) => it.status === 'PENDING').length;

  // 1. Initial Load of Datasets from Storage
  const loadDatasets = async (selectId?: string) => {
    setIsLoadingDatasets(true);
    try {
      const list = await fetchCsvDatasets();
      setDatasets(list);

      // Restore active dataset if specified or currently selected
      const targetId = selectId || selectedDatasetId;
      if (targetId) {
        const found = list.find((d) => d.id === targetId);
        if (found) {
          setActiveDataset(found);
          if (found.batchSize) setBatchSize(found.batchSize);
          if (found.delayMs) setDelayMs(found.delayMs);
          if (typeof found.currentBatchIndex === 'number') setCurrentBatchIndex(found.currentBatchIndex);
        }
      }
    } catch (err) {
      console.error('Error loading CSV datasets:', err);
    } finally {
      setIsLoadingDatasets(false);
    }
  };

  useEffect(() => {
    loadDatasets();
  }, []);

  const showNotification = (text: string, type: 'success' | 'info' | 'error' = 'success') => {
    setNotificationMsg({ text, type });
    setTimeout(() => setNotificationMsg(null), 4000);
  };

  // 2. Select & View Dataset
  const handleSelectDataset = async (dataset: CsvDataset) => {
    setSelectedDatasetId(dataset.id);
    setActiveDataset(dataset);
    setSelectedRecordIds(new Set());
    if (dataset.batchSize) setBatchSize(dataset.batchSize);
    if (dataset.delayMs) setDelayMs(dataset.delayMs);
    if (typeof dataset.currentBatchIndex === 'number') setCurrentBatchIndex(dataset.currentBatchIndex);
    setStatusFilter('OPENABLE');
    setSearchQuery('');
    setPopupBlockedAlert(false);

    // Sync with leads in background
    syncCsvDatasetWithLeads(dataset.id).then((synced) => {
      if (synced) {
        setActiveDataset(synced);
        setDatasets((prev) => prev.map((d) => (d.id === synced.id ? synced : d)));
      }
    });
  };

  // 3. Handle Dataset Parsed from Import Modal
  const handleDatasetParsed = async (
    newDataset: CsvDataset,
    existingDuplicate?: CsvDataset | null
  ) => {
    if (existingDuplicate) {
      setPendingImportDataset(newDataset);
      setExistingDuplicateDataset(existingDuplicate);
      setIsDuplicateModalOpen(true);
      return;
    }

    // Save brand new dataset
    const saved = await saveOrUpdateCsvDataset(newDataset, 'create');
    await loadDatasets(saved.id);
    setSelectedDatasetId(saved.id);
    setActiveDataset(saved);
    showNotification(`Imported and saved "${saved.name}" (${saved.totalUrls} URLs).`);
  };

  // 4. Duplicate Modal Handlers
  const handleDuplicateOpenExisting = (existing: CsvDataset) => {
    setIsDuplicateModalOpen(false);
    handleSelectDataset(existing);
  };

  const handleDuplicateMerge = async () => {
    if (!pendingImportDataset || !existingDuplicateDataset) return;
    setIsDuplicateModalOpen(false);

    const merged = await saveOrUpdateCsvDataset(
      { ...pendingImportDataset, id: existingDuplicateDataset.id },
      'merge'
    );
    await loadDatasets(merged.id);
    setSelectedDatasetId(merged.id);
    setActiveDataset(merged);
    showNotification(`Merged new URLs into "${merged.name}" (Total: ${merged.totalUrls} URLs).`);
  };

  const handleDuplicateReplace = async () => {
    if (!pendingImportDataset) return;
    setIsDuplicateModalOpen(false);

    const replaced = await saveOrUpdateCsvDataset(pendingImportDataset, 'replace');
    await loadDatasets(replaced.id);
    setSelectedDatasetId(replaced.id);
    setActiveDataset(replaced);
    showNotification(`Replaced dataset "${replaced.name}".`);
  };

  // 5. Restart Dataset
  const handleRestartDataset = async (datasetId: string) => {
    setRestartConfirmId(null);
    const restarted = await restartCsvDataset(datasetId);
    if (restarted) {
      if (activeDataset?.id === datasetId) {
        setActiveDataset(restarted);
        setCurrentBatchIndex(0);
      }
      setDatasets((prev) => prev.map((d) => (d.id === datasetId ? restarted : d)));
      showNotification(`Restarted "${restarted.name}". All URLs reset to PENDING.`);
    }
  };

  // 6. Delete Dataset
  const handleDeleteDataset = async (datasetId: string) => {
    setDeleteConfirmId(null);
    await deleteCsvDataset(datasetId);
    if (selectedDatasetId === datasetId) {
      setSelectedDatasetId(null);
      setActiveDataset(null);
    }
    setDatasets((prev) => prev.filter((d) => d.id !== datasetId));
    showNotification(`Deleted dataset.`, 'info');
  };

  // 7. Manual Single URL Status Update
  const handleUpdateUrlStatus = async (
    record: CsvDatasetUrlRecord,
    newStatus: CsvUrlStatus
  ) => {
    if (!activeDataset) return;

    const now = new Date().toISOString();
    const updated = await updateCsvUrlStatuses(activeDataset.id, [
      {
        id: record.id,
        status: newStatus,
        openedAt: newStatus === 'OPENED' ? now : null,
      },
    ]);

    if (updated) {
      setActiveDataset(updated);
      setDatasets((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    }
  };

  // 8. TAB LAUNCH RUNNER LOGIC (Immediate Tab Launch for All Selected URLs)
  const handleOpenBatchSequentially = async (recordsToOpen: CsvDatasetUrlRecord[]) => {
    if (recordsToOpen.length === 0 || !activeDataset) return;

    // Filter out invalid/missing URLs that cannot be opened in browser tabs
    const validRecordsToOpen = recordsToOpen.filter(
      (r) => r.isValidUrl !== false && r.status !== 'INVALID' && (r.normalizedUrl || r.rawUrl)
    );

    if (validRecordsToOpen.length === 0) {
      showNotification('No openable YouTube URLs found in the selected rows.', 'info');
      return;
    }

    setIsOpening(true);
    setIsPaused(false);
    isPausedRef.current = false;
    isOpeningRef.current = true;
    setPopupBlockedAlert(false);

    setOpeningTotalInBatch(validRecordsToOpen.length);
    setOpeningCurrentIndex(0);

    const openedUpdates: { id: string; status: CsvUrlStatus; openedAt: string }[] = [];
    const failedUpdates: { id: string; status: CsvUrlStatus; failedReason: string }[] = [];
    const now = new Date().toISOString();

    // 1. Immediately issue launch/open requests for all selected valid URLs during initial launch phase
    // (Do NOT wait for tabs 1-10 to finish before launching 11-30)
    for (let i = 0; i < validRecordsToOpen.length; i++) {
      const record = validRecordsToOpen[i];
      const targetUrl = record.normalizedUrl || record.rawUrl;

      try {
        const newWin = window.open(targetUrl, '_blank', 'noopener,noreferrer');
        if (!newWin || newWin.closed || typeof newWin.closed === 'undefined') {
          setPopupBlockedAlert(true);
        }

        openedUpdates.push({
          id: record.id,
          status: 'OPENED',
          openedAt: now,
        });
      } catch (err) {
        console.error('Error opening tab:', err);
        setPopupBlockedAlert(true);
        failedUpdates.push({
          id: record.id,
          status: 'FAILED',
          failedReason: 'Browser popup block / error',
        });
      }
    }

    setOpeningCurrentIndex(validRecordsToOpen.length);
    if (validRecordsToOpen.length > 0) {
      setOpeningCurrentUrl(validRecordsToOpen[validRecordsToOpen.length - 1].normalizedUrl || validRecordsToOpen[validRecordsToOpen.length - 1].rawUrl);
    }

    // 2. Keep existing completion and status tracking working after all tabs are launched
    const allUpdates = [...openedUpdates, ...failedUpdates];
    if (allUpdates.length > 0) {
      await updateCsvUrlStatuses(activeDataset.id, allUpdates);

      // Optimistically update local active dataset state
      setActiveDataset((prev) => {
        if (!prev) return prev;
        const updateMap = new Map(allUpdates.map((u) => [u.id, u]));
        const updatedItems = prev.items.map((it) => {
          const u = updateMap.get(it.id);
          if (!u) return it;
          return {
            ...it,
            status: u.status,
            openedAt: 'openedAt' in u && u.openedAt ? u.openedAt : it.openedAt,
            failedReason: 'failedReason' in u ? u.failedReason : it.failedReason,
          };
        });
        const opened = updatedItems.filter((it) => it.status === 'OPENED').length;
        const remaining = updatedItems.filter((it) => it.status === 'PENDING' && it.isValidUrl !== false).length;
        return {
          ...prev,
          items: updatedItems,
          openedCount: opened,
          remainingCount: remaining,
          status: remaining === 0 ? 'COMPLETED' : 'IN_PROGRESS',
        };
      });
    }

    // Refresh datasets list
    const refreshed = await fetchCsvDatasetById(activeDataset.id);
    if (refreshed) {
      setActiveDataset(refreshed);
      setDatasets((prev) => prev.map((d) => (d.id === refreshed.id ? refreshed : d)));
    }

    // 3. Advance batch progress and persist position (Survives refresh, tab switching & restart)
    const openedIdsSet = new Set(allUpdates.map((u) => u.id));
    const nextPendingQueueIdx = openQueue.findIndex(
      (it) => it.status === 'PENDING' && !openedIdsSet.has(it.id)
    );
    const nextBatchIdx = nextPendingQueueIdx >= 0 ? Math.floor(nextPendingQueueIdx / batchSize) : Math.max(0, currentBatchIndex);
    const lastRowOpened = validRecordsToOpen[validRecordsToOpen.length - 1]?.rowNumber || 0;

    setCurrentBatchIndex(nextBatchIdx);
    await updateCsvBatchProgress(activeDataset.id, nextBatchIdx, lastRowOpened, batchSize, delayMs);

    // Remove launched records from active selection
    setSelectedRecordIds((prev) => {
      const next = new Set(prev);
      recordsToOpen.forEach((r) => next.delete(r.id));
      return next;
    });

    setIsOpening(false);
    setIsPaused(false);
    isOpeningRef.current = false;
    isPausedRef.current = false;
  };

  // Resolve unknown subscribers via YouTube Data API v3 or backend channel lookup
  const handleResolveSubscribers = async () => {
    if (!activeDataset) return;
    setIsResolvingSubs(true);
    try {
      const res = await fetch(`/api/csv-datasets/${encodeURIComponent(activeDataset.id)}/resolve-subscribers`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.dataset) {
          setActiveDataset(data.dataset);
          setDatasets((prev) => prev.map((d) => (d.id === data.dataset.id ? data.dataset : d)));
          showNotification(`Subscriber resolution complete. Resolved ${data.resolvedCount || 0} channels.`);
        }
      }
    } catch (err) {
      console.warn('Error resolving subscribers:', err);
      showNotification('Failed to resolve subscribers from YouTube API', 'error');
    } finally {
      setIsResolvingSubs(false);
    }
  };

  const handleTogglePause = () => {
    const nextPaused = !isPaused;
    setIsPaused(nextPaused);
    isPausedRef.current = nextPaused;
  };

  const handleStopOpening = () => {
    isOpeningRef.current = false;
    setIsOpening(false);
    setIsPaused(false);
    isPausedRef.current = false;
  };

  // 9. Batch Calculations & Pagination for Active Dataset
  const filteredRecords = useMemo(() => {
    if (!activeDataset) return [];
    let list: CsvDatasetUrlRecord[] = [];

    // Filter by status tab
    if (statusFilter === 'OPENABLE') {
      list = openQueue;
    } else if (statusFilter === 'SOURCE_ROWS') {
      list = activeDataset.items; // complete source rows in immutable spreadsheet order
    } else if (statusFilter === 'PENDING') {
      list = openQueue.filter((it) => it.status === 'PENDING');
    } else if (statusFilter === 'OPENED') {
      list = activeDataset.items.filter((it) => it.status === 'OPENED');
    } else if (statusFilter === 'FAILED') {
      list = activeDataset.items.filter((it) => it.status === 'FAILED');
    } else if (statusFilter === 'SKIPPED') {
      list = activeDataset.items.filter((it) => it.status === 'SKIPPED');
    } else if (statusFilter === 'UNDER_1000') {
      list = under1kRecordsList;
    } else if (statusFilter === 'UNKNOWN_SUBS') {
      list = unknownSubsRecordsList;
    } else if (statusFilter === 'DUPLICATES') {
      list = duplicateRecordsList;
    } else if (statusFilter === 'INVALID') {
      list = invalidRecordsList;
    } else if (statusFilter === 'LEADS') {
      list = activeDataset.items.filter((it) => it.leadId || it.channelId);
    } else {
      list = openQueue;
    }

    // Filter by search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (it) =>
          it.rawUrl.toLowerCase().includes(q) ||
          (it.normalizedUrl && it.normalizedUrl.toLowerCase().includes(q)) ||
          (it.title && it.title.toLowerCase().includes(q)) ||
          (it.channelName && it.channelName.toLowerCase().includes(q)) ||
          (it.contactEmail && it.contactEmail.toLowerCase().includes(q)) ||
          (it.niche && it.niche.toLowerCase().includes(q)) ||
          (it.rejectionReason && it.rejectionReason.toLowerCase().includes(q)) ||
          (it.invalidReason && it.invalidReason.toLowerCase().includes(q)) ||
          String(it.rowNumber).includes(q)
      );
    }

    return list;
  }, [activeDataset, statusFilter, searchQuery, openQueue, under1kRecordsList, unknownSubsRecordsList, duplicateRecordsList, invalidRecordsList]);

  const totalFiltered = filteredRecords.length;
  const totalBatches = Math.ceil(totalFiltered / batchSize) || 1;
  const pageStartIdx = currentBatchIndex * batchSize;
  const pageEndIdx = Math.min(pageStartIdx + batchSize, totalFiltered);
  const currentBatchRows = filteredRecords.slice(pageStartIdx, pageEndIdx);

  // Selected records derived list (User's selected count is the launch count)
  const selectedRecords = useMemo(() => {
    if (!activeDataset || selectedRecordIds.size === 0) return [];
    return activeDataset.items.filter((it) => selectedRecordIds.has(it.id));
  }, [activeDataset, selectedRecordIds]);

  const handleSelectCountPreset = (count: number) => {
    if (!activeDataset) return;
    const pending = openQueue.filter((it) => it.status === 'PENDING');
    const toSelect = pending.slice(0, count).map((it) => it.id);
    setSelectedRecordIds(new Set(toSelect));
    setBatchSize(count);
  };

  const handleSelectAllPending = () => {
    if (!activeDataset) return;
    const pending = openQueue.filter((it) => it.status === 'PENDING');
    setSelectedRecordIds(new Set(pending.map((it) => it.id)));
  };

  const handleClearSelection = () => {
    setSelectedRecordIds(new Set());
  };

  const handleToggleRecordSelect = (id: string) => {
    setSelectedRecordIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleSelectCurrentBatch = () => {
    const openableInBatch = currentBatchRows.filter((r) => r.isValidUrl !== false && r.status !== 'INVALID');
    const allSelected = openableInBatch.length > 0 && openableInBatch.every((r) => selectedRecordIds.has(r.id));
    setSelectedRecordIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        openableInBatch.forEach((r) => next.delete(r.id));
      } else {
        openableInBatch.forEach((r) => next.add(r.id));
      }
      return next;
    });
  };

  // Resume Target Calculation (Next pending URL index in open queue)
  const nextPendingRecord = useMemo(() => {
    if (!activeDataset) return null;
    return openQueue.find((it) => it.status === 'PENDING') || null;
  }, [activeDataset, openQueue]);

  // Open Next Batch of Pending URLs (Count matches user's selected preset: 5, 10, 20, 30, 50 in strict order)
  const handleOpenNextBatch = () => {
    if (!activeDataset) return;
    if (selectedRecords.length > 0) {
      handleOpenBatchSequentially(selectedRecords);
      return;
    }
    const pendingList = openQueue.filter((it) => it.status === 'PENDING');
    if (pendingList.length === 0) {
      showNotification('All openable channels in this queue have already been launched!', 'info');
      return;
    }
    const batchToOpen = pendingList.slice(0, batchSize);
    handleOpenBatchSequentially(batchToOpen);
  };

  // Open All Remaining Pending URLs in Open Queue
  const handleOpenAllRemaining = () => {
    if (!activeDataset) return;
    const pendingList = openQueue.filter((it) => it.status === 'PENDING');
    if (pendingList.length === 0) {
      showNotification('All openable channels have already been launched!', 'info');
      return;
    }
    handleOpenBatchSequentially(pendingList);
  };

  // Copy URLs to Clipboard
  const handleCopyUrls = (records: CsvDatasetUrlRecord[], label: string) => {
    const urls = records.map((r) => r.normalizedUrl || r.rawUrl).join('\n');
    navigator.clipboard.writeText(urls);
    setCopiedStatus(true);
    showNotification(`Copied ${records.length} URLs to clipboard (${label}).`);
    setTimeout(() => setCopiedStatus(false), 2000);
  };

  // Export Updated CSV (with status, opened timestamp, channel ID, email)
  const handleExportCsv = () => {
    if (!activeDataset) return;

    const exportHeaders = [
      'Row',
      'URL',
      'Normalized URL',
      'Status',
      'Opened At',
      'Channel Name',
      'Contact Email',
      'Niche',
      'Subscribers',
      'Scraping Status',
      'Lead ID',
    ];

    const exportRows = activeDataset.items.map((it) => [
      `"${it.rowNumber}"`,
      `"${it.rawUrl.replace(/"/g, '""')}"`,
      `"${(it.normalizedUrl || '').replace(/"/g, '""')}"`,
      `"${it.status}"`,
      `"${it.openedAt || ''}"`,
      `"${(it.channelName || '').replace(/"/g, '""')}"`,
      `"${(it.contactEmail || '').replace(/"/g, '""')}"`,
      `"${(it.niche || '').replace(/"/g, '""')}"`,
      `"${String(it.subscribers || '').replace(/"/g, '""')}"`,
      `"${it.scrapingStatus || 'NOT_SCRAPED'}"`,
      `"${it.leadId || ''}"`,
    ]);

    const csvString = [exportHeaders.join(','), ...exportRows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `${activeDataset.name.replace(/\.csv$/i, '')}_updated_progress.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showNotification(`Exported updated CSV with opening history and lead data.`);
  };

  // Import Dataset to Main Scraper Workspace
  const handleImportToWorkspaceAction = () => {
    if (!activeDataset || !onImportToWorkspace) return;

    const newVideos: YouTubeVideo[] = activeDataset.items.map((r, idx) => {
      const url = r.normalizedUrl || r.rawUrl;
      const isWatchUrl = url.includes('youtube.com/watch') || url.includes('youtu.be/');
      const videoId = isWatchUrl
        ? url.match(/(?:v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/)?.[1] || `imp_${idx}`
        : `imp_${idx}_${Math.random().toString(36).substring(2, 6)}`;

      return {
        id: videoId,
        url,
        title: r.title || (isWatchUrl ? `Imported Video #${r.rowNumber}` : `${r.channelName || 'Imported Creator'} Channel`),
        channelName: r.channelName || 'Imported Creator',
        channelUrl: !isWatchUrl ? url : undefined,
        contactEmail: r.contactEmail || '',
        niche: r.niche || 'CSV Import',
        subscribers: String(r.subscribers || ''),
        publishedDate: '2026-08-01',
        relativeDate: 'Recent',
        viewCount: 150000,
        viewCountFormatted: '150K',
        formattedViews: '150K',
        isLiveStream: false,
        isShort: false,
        duration: '10:00',
        thumbnailUrl: `https://images.unsplash.com/photo-1611162617213-7d7a39e9b1d7?w=600&auto=format&fit=crop&q=80`,
        categoryTier: 'high',
        selected: true,
      };
    });

    onImportToWorkspace(newVideos);
    showNotification(`Successfully imported ${newVideos.length} links into your Lead Workspace!`);
  };

  return (
    <div className="bg-[#0A0A0A] border border-white/10 rounded-xs p-4 sm:p-6 mb-8 text-white font-mono space-y-6 shadow-2xl">
      
      {/* Top Banner Header & Global Quick Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-5">
        <div className="flex items-center space-x-3.5">
          <div className="p-3 bg-[#D1FF00]/10 border border-[#D1FF00]/40 rounded-xs text-[#D1FF00]">
            <FileSpreadsheet className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center space-x-2.5">
              <h2 className="text-lg font-black uppercase tracking-tight text-white">
                CSV & Google Sheets Batch Tab Opener
              </h2>
              <span className="text-[10px] font-extrabold bg-[#D1FF00] text-black px-2 py-0.5 rounded-2xs uppercase tracking-wider">
                Persistent Engine
              </span>
            </div>
            <p className="text-xs text-white/60 mt-0.5">
              Persistent storage layer • Progress survives refresh, tab switching, and browser restarts.
            </p>
          </div>
        </div>

        {/* Global Import Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setIsImportModalOpen(true)}
            className="px-3.5 py-2 bg-[#D1FF00] hover:bg-white text-black font-extrabold uppercase tracking-wider text-xs rounded-xs transition-colors flex items-center space-x-1.5 shadow-[0_0_10px_rgba(209,255,0,0.3)]"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            <span>Import New CSV / URLs</span>
          </button>
        </div>
      </div>

      {/* Notification Toast */}
      {notificationMsg && (
        <div
          className={`p-3 rounded-xs text-xs font-bold flex items-center justify-between border ${
            notificationMsg.type === 'error'
              ? 'bg-red-950/80 border-red-700 text-red-300'
              : 'bg-[#D1FF00]/10 border-[#D1FF00]/50 text-[#D1FF00]'
          }`}
        >
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notificationMsg.text}</span>
          </div>
          <button onClick={() => setNotificationMsg(null)} className="opacity-60 hover:opacity-100">
            ✕
          </button>
        </div>
      )}

      {/* Browser Popup Blocker Warning Banner */}
      {popupBlockedAlert && (
        <div className="p-3.5 bg-amber-950/80 border border-amber-600 rounded-xs text-xs text-amber-200 flex items-start justify-between gap-3">
          <div className="flex items-start space-x-2.5">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold uppercase tracking-wider">Browser Pop-up Blocker Detected</p>
              <p className="text-[11px] text-amber-300/80 mt-0.5">
                Your browser prevented opening multiple tabs. Please click the pop-up icon in your browser address bar and select <strong>"Always allow pop-ups from this site"</strong> to enable seamless batch opening.
              </p>
            </div>
          </div>
          <button
            onClick={() => setPopupBlockedAlert(false)}
            className="text-xs text-amber-400 hover:underline uppercase font-bold shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* =====================================================================
          VIEW 1: RECENT / SAVED DATASETS TABLE (When no active dataset viewed)
          ===================================================================== */}
      {!activeDataset ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <Clock className="w-4 h-4 text-[#D1FF00]" />
              <h3 className="text-xs font-black uppercase tracking-wider text-white">
                Saved Import History ({datasets.length} Datasets)
              </h3>
            </div>
            <span className="text-[11px] text-white/40">
              Survives browser restarts & refreshes
            </span>
          </div>

          {datasets.length === 0 ? (
            <div className="border-2 border-dashed border-white/10 rounded-xs p-10 text-center space-y-3 bg-[#111]">
              <FileSpreadsheet className="w-10 h-10 mx-auto text-white/30" />
              <div>
                <p className="text-sm font-bold text-white uppercase tracking-wider">
                  No Saved Datasets Found
                </p>
                <p className="text-xs text-white/50 mt-1 max-w-md mx-auto">
                  Upload a CSV, paste YouTube links, or load the demo dataset to begin opening and tracking outreach batches.
                </p>
              </div>
              <button
                onClick={() => setIsImportModalOpen(true)}
                className="px-5 py-2.5 bg-[#D1FF00] hover:bg-white text-black font-extrabold uppercase tracking-wider text-xs rounded-xs transition-colors inline-flex items-center space-x-2 shadow-[0_0_10px_rgba(209,255,0,0.3)]"
              >
                <Plus className="w-4 h-4 stroke-[3]" />
                <span>Import First Dataset</span>
              </button>
            </div>
          ) : (
            <div className="border border-white/10 rounded-xs overflow-x-auto bg-[#0E0E0E]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#141414] text-white/60 uppercase font-bold tracking-wider border-b border-white/10 text-[10px]">
                    <th className="p-3.5">Dataset Name</th>
                    <th className="p-3.5">Import Date</th>
                    <th className="p-3.5">Total URLs</th>
                    <th className="p-3.5">Opening Progress</th>
                    <th className="p-3.5 text-center">Status</th>
                    <th className="p-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {datasets.map((dataset) => {
                    const opened = dataset.openedCount || 0;
                    const total = dataset.totalUrls || dataset.items.length;
                    const remaining = dataset.remainingCount || (total - opened);
                    const percent = total > 0 ? Math.round((opened / total) * 100) : 0;
                    const nextPendingIdx = dataset.items.findIndex((it) => it.status === 'PENDING') + 1;

                    return (
                      <tr
                        key={dataset.id}
                        className="hover:bg-white/5 transition-colors group"
                      >
                        {/* Name & Source */}
                        <td className="p-3.5">
                          <div className="flex items-center space-x-2.5">
                            <div className="p-1.5 bg-[#222] text-[#D1FF00] rounded-2xs">
                              <FileText className="w-4 h-4" />
                            </div>
                            <div>
                              <button
                                onClick={() => handleSelectDataset(dataset)}
                                className="font-bold text-white hover:text-[#D1FF00] hover:underline text-left text-xs transition-colors flex items-center space-x-1.5"
                              >
                                <span>{dataset.name}</span>
                              </button>
                              <span className="text-[10px] text-white/40 uppercase block">
                                Source: {dataset.importSource.replace('_', ' ')}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* Date */}
                        <td className="p-3.5 text-white/60 text-[11px] whitespace-nowrap">
                          {new Date(dataset.importedAt).toLocaleDateString()}{' '}
                          <span className="text-white/30 text-[10px]">
                            {new Date(dataset.importedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </td>

                        {/* URL Count */}
                        <td className="p-3.5 font-bold text-white">
                          <span>{total} URLs</span>
                        </td>

                        {/* Progress Bar & Counts */}
                        <td className="p-3.5 min-w-[200px]">
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-[#D1FF00] font-bold">
                                {opened} opened ({percent}%)
                              </span>
                              <span className="text-amber-400 font-medium">
                                {remaining} remaining
                              </span>
                            </div>
                            <div className="w-full bg-black h-1.5 rounded-2xs overflow-hidden border border-white/10">
                              <div
                                className="bg-[#D1FF00] h-full transition-all duration-300 shadow-[0_0_6px_#D1FF00]"
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                          </div>
                        </td>

                        {/* Status Badge */}
                        <td className="p-3.5 text-center">
                          {dataset.status === 'COMPLETED' ? (
                            <span className="px-2 py-0.5 bg-[#D1FF00]/15 text-[#D1FF00] border border-[#D1FF00]/40 rounded-2xs text-[10px] font-bold uppercase">
                              Completed
                            </span>
                          ) : dataset.status === 'IN_PROGRESS' ? (
                            <span className="px-2 py-0.5 bg-cyan-500/15 text-cyan-400 border border-cyan-500/40 rounded-2xs text-[10px] font-bold uppercase">
                              In Progress
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-white/10 text-white/60 border border-white/20 rounded-2xs text-[10px] font-bold uppercase">
                              Pending
                            </span>
                          )}
                        </td>

                        {/* Actions */}
                        <td className="p-3.5 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end space-x-1.5">
                            {/* CONTINUE / OPEN REMAINING BUTTON */}
                            {remaining > 0 ? (
                              <button
                                onClick={() => {
                                  handleSelectDataset(dataset);
                                }}
                                className="px-3 py-1.5 bg-[#D1FF00] hover:bg-white text-black font-extrabold uppercase tracking-wider text-[11px] rounded-xs transition-colors flex items-center space-x-1 shadow-sm"
                                title={`Continue opening from URL #${nextPendingIdx > 0 ? nextPendingIdx : 1}`}
                              >
                                <Play className="w-3 h-3 fill-current" />
                                <span>Continue #{nextPendingIdx > 0 ? nextPendingIdx : 1}</span>
                              </button>
                            ) : (
                              <button
                                onClick={() => handleSelectDataset(dataset)}
                                className="px-3 py-1.5 bg-[#222] hover:bg-[#D1FF00] hover:text-black border border-white/20 text-white font-bold uppercase tracking-wider text-[11px] rounded-xs transition-colors flex items-center space-x-1"
                              >
                                <Eye className="w-3 h-3" />
                                <span>View</span>
                              </button>
                            )}

                            {/* RESTART BUTTON */}
                            <button
                              onClick={() => setRestartConfirmId(dataset.id)}
                              className="p-1.5 bg-[#181818] hover:bg-white/10 border border-white/10 text-white/60 hover:text-white rounded-xs transition-colors"
                              title="Restart Dataset (Reset all to PENDING)"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>

                            {/* DELETE BUTTON */}
                            <button
                              onClick={() => setDeleteConfirmId(dataset.id)}
                              className="p-1.5 bg-red-950/30 hover:bg-red-900/60 border border-red-900/40 text-red-400 hover:text-red-200 rounded-xs transition-colors"
                              title="Delete Dataset"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* =====================================================================
            VIEW 2: ACTIVE DATASET DETAIL INSPECTOR & BATCH RUNNER
            ===================================================================== */
        <div className="space-y-6">
          
          {/* Breadcrumb Navigation & Top Metadata Header */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-[#111] p-4 border border-white/15 rounded-xs">
            <div className="space-y-1.5">
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => {
                    setSelectedDatasetId(null);
                    setActiveDataset(null);
                  }}
                  className="px-2 py-1 bg-black hover:bg-white/10 border border-white/20 text-white/80 hover:text-white text-[11px] font-bold uppercase rounded-xs transition-colors flex items-center space-x-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>All Datasets</span>
                </button>
                <span className="text-white/30">/</span>
                <span className="text-sm font-black text-[#D1FF00] uppercase truncate">
                  {activeDataset.name}
                </span>
                <span className="text-[10px] bg-white/10 px-1.5 py-0.5 rounded-2xs text-white/70 uppercase">
                  {activeDataset.importSource.replace('_', ' ')}
                </span>
              </div>

              {/* Progress Summary Metrics */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[#D1FF00] font-bold">
                  ✓ {activeDataset.openedCount} Opened
                </span>
                <span className="text-white/30">•</span>
                <span className="text-amber-400 font-bold">
                  ⏳ {activeDataset.remainingCount} Remaining
                </span>
                {activeDataset.failedCount > 0 && (
                  <>
                    <span className="text-white/30">•</span>
                    <span className="text-red-400 font-bold">
                      ✗ {activeDataset.failedCount} Failed
                    </span>
                  </>
                )}
                {activeDataset.items.some((it) => it.leadId || it.channelId) && (
                  <>
                    <span className="text-white/30">•</span>
                    <span className="text-emerald-400 font-bold flex items-center space-x-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>
                        {activeDataset.items.filter((it) => it.leadId || it.channelId).length} Discovered Leads
                      </span>
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Quick Actions for Dataset */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                onClick={() => setIsDiagnosticModalOpen(true)}
                className="px-3 py-1.5 bg-[#1a1a1a] hover:bg-amber-500/20 hover:text-amber-300 border border-white/20 text-white text-xs font-bold uppercase tracking-wider rounded-xs transition-colors flex items-center space-x-1.5"
                title="View full audit & diagnostic report of spreadsheet rows"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                <span>Dataset Audit</span>
              </button>

              <button
                onClick={handleExportCsv}
                className="px-3 py-1.5 bg-[#1a1a1a] hover:bg-white/10 border border-white/20 text-white text-xs font-bold uppercase tracking-wider rounded-xs transition-colors flex items-center space-x-1.5"
                title="Export CSV with updated status, opened timestamps and lead links"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Progress CSV</span>
              </button>

              {onImportToWorkspace && (
                <button
                  onClick={handleImportToWorkspaceAction}
                  className="px-3 py-1.5 bg-[#222] hover:bg-[#D1FF00] hover:text-black border border-white/20 text-white text-xs font-bold uppercase tracking-wider rounded-xs transition-colors flex items-center space-x-1.5"
                  title="Import these links into the main Lead Workspace table"
                >
                  <Table className="w-3.5 h-3.5" />
                  <span>Import to Workspace</span>
                </button>
              )}

              <button
                onClick={() => setRestartConfirmId(activeDataset.id)}
                className="px-2.5 py-1.5 bg-[#181818] hover:bg-white/10 border border-white/20 text-white/70 hover:text-white text-xs font-bold uppercase rounded-xs transition-colors"
                title="Reset all URL statuses to PENDING"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* =====================================================================
              REAL DATASET STATUS COUNTERS (Part 1 & Part 2 Requirements)
              ===================================================================== */}
          <div className="bg-[#0D0D0D] border border-white/15 rounded-xs p-3.5 space-y-3 font-mono">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-2">
              <div className="flex items-center space-x-2">
                <span className="w-2 h-2 rounded-full bg-[#D1FF00]" />
                <span className="text-xs font-black uppercase tracking-wider text-white">
                  Source Audit & Pipeline Counters
                </span>
              </div>
              <div className="flex items-center space-x-3 text-[11px]">
                <label className="flex items-center space-x-1.5 cursor-pointer text-white/80 hover:text-white select-none">
                  <input
                    type="checkbox"
                    checked={minSubsFilterActive}
                    onChange={(e) => setMinSubsFilterActive(e.target.checked)}
                    className="accent-[#D1FF00] rounded-2xs"
                  />
                  <span className="font-bold uppercase text-[10px]">Min 1,000 Subs Filter ({minSubsFilterActive ? 'Active' : 'Disabled'})</span>
                </label>
                {unknownSubsCount > 0 && (
                  <button
                    onClick={handleResolveSubscribers}
                    disabled={isResolvingSubs}
                    className="px-2 py-0.5 bg-[#222] hover:bg-[#D1FF00] hover:text-black text-[#D1FF00] border border-[#D1FF00]/40 rounded-2xs text-[10px] font-bold uppercase transition-colors disabled:opacity-50"
                  >
                    {isResolvingSubs ? 'Resolving Subs...' : 'Verify Unknown via YouTube API'}
                  </button>
                )}
              </div>
            </div>

            {/* 6 Authoritative Real Calculated Counters */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
              {/* 1. SOURCE ROWS */}
              <div className="bg-[#141414] border border-white/10 p-2.5 rounded-2xs space-y-1">
                <div className="text-[10px] uppercase font-bold text-white/50 tracking-wider">
                  Source Rows
                </div>
                <div className="text-base font-black text-white">
                  {totalSourceRows.toLocaleString()}
                </div>
                <div className="text-[10px] text-white/40 truncate">
                  Original spreadsheet
                </div>
              </div>

              {/* 2. VALID YOUTUBE URLS */}
              <div className="bg-[#141414] border border-white/10 p-2.5 rounded-2xs space-y-1">
                <div className="text-[10px] uppercase font-bold text-cyan-400/80 tracking-wider">
                  Valid YouTube URLs
                </div>
                <div className="text-base font-black text-cyan-400">
                  {validUrlsCount.toLocaleString()}
                </div>
                <div className="text-[10px] text-white/40 truncate">
                  {invalidUrlsCount} invalid / missing
                </div>
              </div>

              {/* 3. UNDER 1000 SUBSCRIBERS */}
              <div className="bg-[#141414] border border-red-900/30 p-2.5 rounded-2xs space-y-1">
                <div className="text-[10px] uppercase font-bold text-red-400/80 tracking-wider">
                  Under 1,000 Subs
                </div>
                <div className="text-base font-black text-red-400">
                  {under1kSubsCount.toLocaleString()}
                </div>
                <div className="text-[10px] text-red-400/60 truncate">
                  Rejected (&lt; 1,000)
                </div>
              </div>

              {/* 4. UNKNOWN SUBSCRIBERS */}
              <div className="bg-[#141414] border border-amber-900/30 p-2.5 rounded-2xs space-y-1">
                <div className="text-[10px] uppercase font-bold text-amber-400/80 tracking-wider">
                  Unknown Subs
                </div>
                <div className="text-base font-black text-amber-400">
                  {unknownSubsCount.toLocaleString()}
                </div>
                <div className="text-[10px] text-amber-400/60 truncate">
                  {minSubsFilterActive ? 'Excluded from queue' : 'Allowed in queue'}
                </div>
              </div>

              {/* 5. DUPLICATES */}
              <div className="bg-[#141414] border border-blue-900/30 p-2.5 rounded-2xs space-y-1">
                <div className="text-[10px] uppercase font-bold text-blue-400/80 tracking-wider">
                  Duplicates
                </div>
                <div className="text-base font-black text-blue-400">
                  {duplicateUrlsCount.toLocaleString()}
                </div>
                <div className="text-[10px] text-blue-400/60 truncate">
                  1st occurrence kept
                </div>
              </div>

              {/* 6. OPENABLE CHANNELS */}
              <div className="bg-[#141414] border border-[#D1FF00]/40 p-2.5 rounded-2xs space-y-1 shadow-[0_0_8px_rgba(209,255,0,0.15)]">
                <div className="text-[10px] uppercase font-bold text-[#D1FF00] tracking-wider">
                  Openable Channels
                </div>
                <div className="text-base font-black text-[#D1FF00]">
                  {openableChannelsCount.toLocaleString()}
                </div>
                <div className="text-[10px] text-[#D1FF00]/70 truncate">
                  {openedInQueueCount} opened • {remainingInQueueCount} left
                </div>
              </div>
            </div>
          </div>

          {/* "Resume Where I Left Off" Banner */}
          {activeDataset.remainingCount > 0 && activeDataset.openedCount > 0 && nextPendingRecord && (
            <div className="p-3.5 bg-gradient-to-r from-[#D1FF00]/15 via-black to-[#111] border border-[#D1FF00]/50 rounded-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-mono">
              <div className="flex items-center space-x-2.5">
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#D1FF00] animate-pulse" />
                <div>
                  <span className="font-black uppercase text-[#D1FF00]">
                    Resume Where You Left Off:
                  </span>{' '}
                  <span className="text-white">
                    Next URL is <strong>#{nextPendingRecord.rowNumber}</strong> ({nextPendingRecord.channelName || nextPendingRecord.rawUrl})
                  </span>
                </div>
              </div>

              <button
                onClick={handleOpenNextBatch}
                disabled={isOpening}
                className="px-4 py-1.5 bg-[#D1FF00] hover:bg-white text-black font-extrabold uppercase tracking-wider text-xs rounded-xs transition-transform hover:scale-105 flex items-center justify-center space-x-1.5 shadow-[0_0_10px_rgba(209,255,0,0.3)] shrink-0"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Continue Next ({Math.min(batchSize, activeDataset.remainingCount)} Tabs)</span>
              </button>
            </div>
          )}

          {/* Batch Config Controls Bar: Preset Tab Limit (5, 10, 20, 30, 50 Tabs), Delay, Delay Options */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#111] p-3.5 border border-white/10 rounded-xs text-xs">
            {/* 1. PRESET TAB LIMIT OPTION SELECTOR (5, 10, 20, 30, 50 Tabs) */}
            <div className="md:col-span-2">
              <label className="text-[10px] uppercase text-[#D1FF00] block font-bold mb-1">
                Select Tabs to Launch (5, 10, 20, 30, 50)
              </label>
              <div className="flex items-center space-x-1.5">
                {[5, 10, 20, 30, 50].map((limit) => (
                  <button
                    key={limit}
                    type="button"
                    onClick={() => {
                      setBatchSize(limit);
                      setCurrentBatchIndex(0);
                      updateCsvBatchProgress(activeDataset.id, 0, undefined, limit, delayMs);
                    }}
                    className={`flex-1 py-2 px-2 text-xs font-extrabold uppercase rounded-xs transition-all border ${
                      batchSize === limit
                        ? 'bg-[#D1FF00] text-black border-[#D1FF00] shadow-[0_0_10px_rgba(209,255,0,0.3)]'
                        : 'bg-black text-white/70 hover:text-white border-white/20'
                    }`}
                  >
                    {limit} Tabs
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Delay Between Tabs */}
            <div>
              <label className="text-[10px] uppercase text-white/50 block font-bold mb-1">
                Delay Between Tabs
              </label>
              <select
                value={delayMs}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setDelayMs(val);
                  updateCsvBatchProgress(activeDataset.id, currentBatchIndex, undefined, batchSize, val);
                }}
                className="w-full bg-black border border-white/20 rounded-xs px-2.5 py-2 text-xs font-mono text-white focus:outline-none"
              >
                <option value={300}>300 ms (Fast)</option>
                <option value={600}>600 ms [Recommended]</option>
                <option value={1000}>1000 ms (1 sec)</option>
                <option value={1500}>1500 ms (1.5 sec)</option>
              </select>
            </div>
          </div>

          {/* Active Batch Action Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-black p-4 border border-[#D1FF00]/40 rounded-xs shadow-lg">
            {/* Batch Info */}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs uppercase font-bold text-white">
                <span className="text-[#D1FF00] font-black">
                  BATCH {currentBatchIndex + 1} OF {totalBatches}
                </span>
                <span className="text-white/40">|</span>
                <span className="text-white">
                  SOURCE ROWS {currentBatchRows.length > 0 ? `${currentBatchRows[0].rowNumber}–${currentBatchRows[currentBatchRows.length - 1].rowNumber}` : '0'} OF {totalSourceRows}
                </span>
                <span className="text-white/40">|</span>
                <span className="text-white/80">
                  {currentBatchRows.length} ROWS IN CURRENT PAGE
                </span>
                {selectedRecordIds.size > 0 && (
                  <>
                    <span className="text-white/40">|</span>
                    <span className="text-[#D1FF00]">
                      {selectedRecordIds.size} SELECTED FOR LAUNCH
                    </span>
                  </>
                )}
              </div>
              <p className="text-[11px] text-white/50 font-mono">
                Viewing rows <strong>#{pageStartIdx + 1}</strong> to <strong>#{pageEndIdx}</strong> of {totalFiltered} filtered (Original source rows #{currentBatchRows.length > 0 ? `${currentBatchRows[0].rowNumber}–${currentBatchRows[currentBatchRows.length - 1].rowNumber}` : '0'} in immutable spreadsheet order).
              </p>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* PRIMARY LAUNCH BUTTON (User's selected count is the launch count) */}
              {selectedRecordIds.size > 0 ? (
                <button
                  onClick={() => {
                    const toOpen = activeDataset.items.filter((r) => selectedRecordIds.has(r.id));
                    handleOpenBatchSequentially(toOpen);
                  }}
                  disabled={isOpening}
                  className="px-4 py-2.5 bg-[#D1FF00] hover:bg-white disabled:opacity-40 text-black font-extrabold uppercase tracking-wider text-xs rounded-xs shadow-[0_0_12px_rgba(209,255,0,0.35)] transition-all flex items-center space-x-2"
                  title={`Launch all ${selectedRecordIds.size} selected tabs immediately`}
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>OPEN SELECTED ({selectedRecordIds.size} TABS IMMEDIATELY)</span>
                </button>
              ) : (
                <button
                  onClick={handleOpenNextBatch}
                  disabled={isOpening || activeDataset.remainingCount === 0}
                  className="px-4 py-2.5 bg-[#D1FF00] hover:bg-white disabled:opacity-40 text-black font-extrabold uppercase tracking-wider text-xs rounded-xs shadow-[0_0_12px_rgba(209,255,0,0.35)] transition-all flex items-center space-x-2"
                  title={`Launch next ${Math.min(batchSize, activeDataset.remainingCount)} tabs immediately`}
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>OPEN NEXT {Math.min(batchSize, activeDataset.remainingCount)} TABS</span>
                </button>
              )}

              {/* OPEN CURRENT PAGE BATCH */}
              <button
                onClick={() => handleOpenBatchSequentially(currentBatchRows)}
                disabled={isOpening || currentBatchRows.length === 0}
                className="px-3.5 py-2.5 bg-[#181818] hover:bg-white/10 border border-white/20 text-white font-bold uppercase tracking-wider text-xs rounded-xs transition-colors flex items-center space-x-1.5"
                title={`Open all ${currentBatchRows.length} tabs on current page`}
              >
                <Play className="w-3.5 h-3.5" />
                <span>PAGE ROWS ({currentBatchRows.length})</span>
              </button>

              {/* OPEN ALL REMAINING */}
              {activeDataset.remainingCount > 0 && (
                <button
                  onClick={handleOpenAllRemaining}
                  disabled={isOpening}
                  className="px-3.5 py-2.5 bg-[#181818] hover:bg-[#D1FF00] hover:text-black border border-white/20 text-white font-bold uppercase tracking-wider text-xs rounded-xs transition-colors flex items-center space-x-1.5"
                  title={`Open all ${activeDataset.remainingCount} pending URLs`}
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>OPEN ALL ({activeDataset.remainingCount})</span>
                </button>
              )}

              {/* COPY BATCH URLS */}
              <button
                onClick={() => handleCopyUrls(currentBatchRows, 'Current Batch')}
                className="px-3 py-2.5 bg-[#111] hover:bg-white/10 border border-white/20 text-white font-bold uppercase tracking-wider text-xs rounded-xs transition-colors flex items-center space-x-1.5"
              >
                {copiedStatus ? <Check className="w-4 h-4 text-[#D1FF00]" /> : <Copy className="w-4 h-4" />}
                <span>{copiedStatus ? 'Copied' : 'Copy Batch URLs'}</span>
              </button>
            </div>
          </div>

          {/* Live Tab Opening Progress Runner (With Pause / Stop & Status Indicator) */}
          {isOpening && (
            <div className="space-y-3 bg-[#111] p-4 border border-[#D1FF00] rounded-xs shadow-xl animate-in fade-in duration-150">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-bold">
                <div className="flex items-center space-x-2.5">
                  <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#D1FF00] animate-ping" />
                  <span className="text-white uppercase">
                    {isPaused ? 'Opening Paused' : `Opening ${openingTotalInBatch} browser tabs sequentially...`}
                  </span>
                </div>

                <div className="flex items-center space-x-3">
                  <span className="text-[#D1FF00] font-mono font-black text-sm">
                    {openingCurrentIndex} / {openingTotalInBatch} TABS OPENED
                  </span>

                  {/* Pause / Resume Button */}
                  <button
                    onClick={handleTogglePause}
                    className="px-3 py-1 bg-[#222] hover:bg-white/20 border border-white/20 text-white font-bold uppercase rounded-xs transition-colors flex items-center space-x-1"
                  >
                    {isPaused ? <Play className="w-3 h-3 fill-current text-[#D1FF00]" /> : <Pause className="w-3 h-3 text-amber-400" />}
                    <span>{isPaused ? 'Resume' : 'Pause'}</span>
                  </button>

                  {/* Stop Button */}
                  <button
                    onClick={handleStopOpening}
                    className="px-3 py-1 bg-red-950 hover:bg-red-900 border border-red-700 text-red-300 font-bold uppercase rounded-xs transition-colors"
                  >
                    Stop
                  </button>
                </div>
              </div>

              {/* Progress Bar */}
              <div className="h-2.5 bg-black rounded-xs overflow-hidden border border-white/20">
                <div
                  className="h-full bg-[#D1FF00] transition-all duration-200 shadow-[0_0_10px_#D1FF00]"
                  style={{
                    width: `${openingTotalInBatch > 0 ? (openingCurrentIndex / openingTotalInBatch) * 100 : 0}%`,
                  }}
                />
              </div>

              {openingCurrentUrl && (
                <div className="text-[11px] text-white/50 truncate">
                  Opening: <span className="text-[#D1FF00]">{openingCurrentUrl}</span>
                </div>
              )}
            </div>
          )}

          {/* Status Filter Tabs & Search Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-3 text-xs">
            {/* Filter Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: 'OPENABLE' as const, label: 'Openable Queue', count: openableChannelsCount },
                  { key: 'SOURCE_ROWS' as const, label: 'All Source Rows', count: totalSourceRows },
                  { key: 'PENDING' as const, label: 'Pending in Queue', count: remainingInQueueCount },
                  { key: 'OPENED' as const, label: 'Opened', count: activeDataset.items.filter((i) => i.status === 'OPENED').length },
                  { key: 'UNDER_1000' as const, label: '< 1K Subs (Rejected)', count: under1kSubsCount },
                  { key: 'UNKNOWN_SUBS' as const, label: 'Unknown Subs', count: unknownSubsCount },
                  { key: 'DUPLICATES' as const, label: 'Duplicates', count: duplicateUrlsCount },
                  ...(invalidUrlsCount > 0
                    ? [{ key: 'INVALID' as const, label: 'Not Openable', count: invalidUrlsCount }]
                    : []),
                  {
                    key: 'LEADS' as const,
                    label: 'Verified Leads',
                    count: activeDataset.items.filter((i) => i.leadId || i.channelId).length,
                  },
                ]
              ).map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => {
                    setStatusFilter(tab.key);
                    setCurrentBatchIndex(0);
                  }}
                  className={`px-3 py-1.5 font-bold uppercase rounded-xs transition-colors flex items-center space-x-1.5 ${
                    statusFilter === tab.key
                      ? 'bg-[#D1FF00] text-black shadow-xs'
                      : tab.key === 'UNDER_1000'
                      ? 'bg-red-950/20 text-red-300 hover:bg-red-900/30 border border-red-900/40'
                      : tab.key === 'UNKNOWN_SUBS'
                      ? 'bg-amber-950/20 text-amber-300 hover:bg-amber-900/30 border border-amber-900/40'
                      : tab.key === 'INVALID'
                      ? 'bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 border border-amber-500/30'
                      : 'bg-[#141414] text-white/60 hover:text-white border border-white/10'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-[10px] px-1 py-0.2 rounded-2xs ${
                      statusFilter === tab.key
                        ? 'bg-black text-[#D1FF00]'
                        : tab.key === 'UNDER_1000'
                        ? 'bg-red-950 text-red-300 font-bold'
                        : tab.key === 'UNKNOWN_SUBS'
                        ? 'bg-amber-950 text-amber-300 font-bold'
                        : tab.key === 'INVALID'
                        ? 'bg-amber-500/20 text-amber-300 font-bold'
                        : 'bg-white/10 text-white/50'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>

            {/* Search Input */}
            <div className="relative min-w-[220px]">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-white/40" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentBatchIndex(0);
                }}
                placeholder="Search URL, channel, email..."
                className="w-full bg-black border border-white/20 rounded-xs pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-white/30 focus:border-[#D1FF00] focus:outline-none"
              />
            </div>
          </div>

          {/* Batch Page Navigator */}
          {totalBatches > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs uppercase font-bold text-white/50 mr-1">Switch Page:</span>
              {Array.from({ length: totalBatches }).map((_, bIdx) => {
                const bStart = bIdx * batchSize + 1;
                const bEnd = Math.min((bIdx + 1) * batchSize, totalFiltered);
                const isCurrent = currentBatchIndex === bIdx;

                return (
                  <button
                    key={bIdx}
                    onClick={() => {
                      setCurrentBatchIndex(bIdx);
                      updateCsvBatchProgress(activeDataset.id, bIdx);
                    }}
                    className={`px-2.5 py-1 text-xs font-bold uppercase rounded-xs transition-colors border ${
                      isCurrent
                        ? 'bg-[#D1FF00] text-black border-[#D1FF00]'
                        : 'bg-[#111] text-white/70 hover:text-white border-white/20'
                    }`}
                  >
                    P{bIdx + 1} ({bStart}–{bEnd})
                  </button>
                );
              })}
            </div>
          )}

          {/* Quick Tab Launch Selection Toolbar (User's selected count is the launch count) */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#141414] p-2.5 border border-white/10 rounded-xs text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-white/50 uppercase mr-1">Select to Open:</span>
              {[5, 10, 20, 30, 50].map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => handleSelectCountPreset(count)}
                  className={`px-2.5 py-1 text-[11px] font-extrabold uppercase rounded-2xs transition-colors border ${
                    selectedRecordIds.size === count
                      ? 'bg-[#D1FF00] text-black border-[#D1FF00] shadow-[0_0_8px_rgba(209,255,0,0.3)]'
                      : 'bg-black text-white/70 hover:text-white border-white/20'
                  }`}
                  title={`Select first ${count} pending tabs to launch immediately`}
                >
                  {count} Tabs
                </button>
              ))}
              <button
                type="button"
                onClick={handleSelectAllPending}
                className="px-2.5 py-1 text-[11px] font-bold uppercase rounded-2xs bg-black text-white/70 hover:text-white border border-white/20 transition-colors"
                title="Select all pending tabs"
              >
                All Pending ({activeDataset.remainingCount})
              </button>
              {selectedRecordIds.size > 0 && (
                <button
                  type="button"
                  onClick={handleClearSelection}
                  className="px-2 py-1 text-[11px] text-white/40 hover:text-white underline uppercase transition-colors"
                >
                  Clear Selection
                </button>
              )}
            </div>

            {selectedRecordIds.size > 0 && (
              <span className="text-[11px] font-bold text-[#D1FF00] uppercase">
                ✓ {selectedRecordIds.size} tabs selected for immediate launch
              </span>
            )}
          </div>

          {/* Interactive URL Data Table */}
          <div className="border border-white/10 rounded-xs overflow-x-auto bg-[#0A0A0A]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#141414] text-white/60 uppercase font-bold tracking-wider border-b border-white/10 text-[10px]">
                  <th className="p-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={
                        currentBatchRows.length > 0 &&
                        currentBatchRows.every((r) => selectedRecordIds.has(r.id))
                      }
                      onChange={handleToggleSelectCurrentBatch}
                      className="rounded-xs accent-[#D1FF00] cursor-pointer"
                      title="Select/Deselect current page"
                    />
                  </th>
                  <th className="p-3 w-12 text-center">Row</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">YouTube URL</th>
                  <th className="p-3">Channel / Creator</th>
                  <th className="p-3">Contact Email</th>
                  <th className="p-3">Niche / Subs</th>
                  <th className="p-3">Opened At</th>
                  <th className="p-3 text-center">Lead Status</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {currentBatchRows.map((record) => {
                  const isOpened = record.status === 'OPENED';
                  const isFailed = record.status === 'FAILED';
                  const isSkipped = record.status === 'SKIPPED';
                  const isSelected = selectedRecordIds.has(record.id);
                  const targetUrl = record.normalizedUrl || record.rawUrl;

                  return (
                    <tr
                      key={record.id}
                      className={`hover:bg-white/5 transition-colors ${
                        isSelected
                          ? 'bg-[#D1FF00]/10'
                          : isOpened
                          ? 'bg-[#D1FF00]/5'
                          : isFailed
                          ? 'bg-red-950/20'
                          : ''
                      }`}
                    >
                      {/* Selection Checkbox */}
                      <td className="p-3 text-center">
                        {record.isValidUrl === false || record.status === 'INVALID' ? (
                          <span title="Invalid/missing URL cannot be selected for launch">
                            <Square className="w-3.5 h-3.5 mx-auto text-white/10 cursor-not-allowed" />
                          </span>
                        ) : record.isDuplicate ? (
                          <span title={`Duplicate URL: First occurrence was kept at Row #${record.duplicateOfRow}`}>
                            <Square className="w-3.5 h-3.5 mx-auto text-blue-400/20 cursor-not-allowed" />
                          </span>
                        ) : minSubsFilterActive && (record.subscriberStatus === 'BELOW_THRESHOLD' || (typeof record.subscriberCount === 'number' && record.subscriberCount < 1000)) ? (
                          <span title={record.rejectionReason || 'Rejected: Below 1,000 subscriber threshold'}>
                            <Square className="w-3.5 h-3.5 mx-auto text-red-400/20 cursor-not-allowed" />
                          </span>
                        ) : minSubsFilterActive && (record.subscriberStatus === 'UNKNOWN' || record.subscriberCount === null || record.subscriberCount === undefined) ? (
                          <span title="Subscriber count unknown. Excluded from launch queue while min 1,000 subs filter is active.">
                            <Square className="w-3.5 h-3.5 mx-auto text-amber-400/20 cursor-not-allowed" />
                          </span>
                        ) : (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleToggleRecordSelect(record.id)}
                            className="rounded-xs accent-[#D1FF00] cursor-pointer"
                            title={`Select row #${record.rowNumber} for launch`}
                          />
                        )}
                      </td>

                      {/* Row number */}
                      <td className="p-3 text-center text-white/40 font-mono text-[11px]">
                        #{record.rowNumber}
                      </td>

                      {/* Status Selector Dropdown / Badge */}
                      <td className="p-3">
                        {record.isValidUrl === false || record.status === 'INVALID' ? (
                          <span
                            className="px-2 py-0.5 bg-amber-500/15 text-amber-300 border border-amber-500/40 rounded-2xs text-[10px] font-bold uppercase inline-flex items-center space-x-1"
                            title={record.invalidReason || 'Non-openable lead record'}
                          >
                            <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                            <span>{!record.rawUrl || !record.rawUrl.trim() ? 'Missing URL' : 'Invalid URL'}</span>
                          </span>
                        ) : record.isDuplicate ? (
                          <span
                            className="px-2 py-0.5 bg-blue-500/15 text-blue-300 border border-blue-500/40 rounded-2xs text-[10px] font-bold uppercase inline-flex items-center space-x-1"
                            title={`Duplicate URL: Matches Row #${record.duplicateOfRow}. First occurrence was kept in open queue.`}
                          >
                            <Copy className="w-2.5 h-2.5 shrink-0" />
                            <span>Dupe (Row #{record.duplicateOfRow})</span>
                          </span>
                        ) : (record.subscriberStatus === 'BELOW_THRESHOLD' || (typeof record.subscriberCount === 'number' && record.subscriberCount < 1000)) ? (
                          <span
                            className="px-2 py-0.5 bg-red-500/15 text-red-300 border border-red-500/40 rounded-2xs text-[10px] font-bold uppercase inline-flex items-center space-x-1"
                            title={record.rejectionReason || `REJECTED — BELOW SUBSCRIBER THRESHOLD (${record.subscriberCount?.toLocaleString() || record.subscribers} subs < 1,000)`}
                          >
                            <AlertCircle className="w-2.5 h-2.5 shrink-0" />
                            <span>Below 1k Subs</span>
                          </span>
                        ) : minSubsFilterActive && (record.subscriberStatus === 'UNKNOWN' || record.subscriberCount === null || record.subscriberCount === undefined) ? (
                          <span
                            className="px-2 py-0.5 bg-amber-500/15 text-amber-300 border border-amber-500/40 rounded-2xs text-[10px] font-bold uppercase inline-flex items-center space-x-1"
                            title="SUBSCRIBER COUNT UNKNOWN (Excluded from open queue while filter active)"
                          >
                            <HelpCircle className="w-2.5 h-2.5 shrink-0" />
                            <span>Subs Unknown</span>
                          </span>
                        ) : (
                          <select
                            value={record.status}
                            onChange={(e) => handleUpdateUrlStatus(record, e.target.value as CsvUrlStatus)}
                            className={`bg-black border text-[11px] font-bold uppercase rounded-2xs px-2 py-1 focus:outline-none ${
                              isOpened
                                ? 'border-[#D1FF00]/60 text-[#D1FF00]'
                                : isFailed
                                ? 'border-red-600 text-red-400'
                                : isSkipped
                                ? 'border-amber-600 text-amber-400'
                                : 'border-white/20 text-white/60'
                            }`}
                          >
                            <option value="PENDING">Pending</option>
                            <option value="OPENED">✓ Opened</option>
                            <option value="SKIPPED">Skipped</option>
                            <option value="FAILED">Failed</option>
                          </select>
                        )}
                      </td>

                      {/* URL with Canonical info */}
                      <td className="p-3 max-w-[260px]">
                        {record.isValidUrl === false || record.status === 'INVALID' ? (
                          <div className="space-y-0.5">
                            {record.rawUrl && record.rawUrl.trim() ? (
                              <span className="text-amber-200 font-mono text-xs truncate block line-through opacity-80" title={record.rawUrl}>
                                {record.rawUrl}
                              </span>
                            ) : (
                              <span className="text-white/30 italic text-[11px] block">
                                [Blank / Missing URL in Source Row]
                              </span>
                            )}
                            <span className="text-[10px] text-amber-400/90 font-mono block truncate" title={record.invalidReason}>
                              ⚠ {record.invalidReason || 'Not an openable link'}
                            </span>
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <a
                              href={targetUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#D1FF00] hover:underline flex items-center space-x-1 truncate font-mono text-xs"
                            >
                              <span className="truncate">{targetUrl}</span>
                              <ExternalLink className="w-3 h-3 shrink-0 text-white/40" />
                            </a>
                            {record.canonicalId && record.canonicalId !== targetUrl && (
                              <span className="text-[10px] text-white/40 truncate block font-mono">
                                Canonical: {record.canonicalId}
                              </span>
                            )}
                            {record.isDuplicate && (
                              <span className="text-[10px] text-blue-400 block font-mono">
                                Duplicate of Row #{record.duplicateOfRow} (1st occurrence kept)
                              </span>
                            )}
                            {record.rejectionReason && !record.isDuplicate && (
                              <span className="text-[10px] text-red-400 block font-mono truncate" title={record.rejectionReason}>
                                {record.rejectionReason}
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Channel Name / Title */}
                      <td className="p-3 text-white font-medium max-w-[180px] truncate">
                        <div className="truncate font-bold text-white/90">
                          {record.channelName || record.title || '—'}
                        </div>
                        {record.title && record.channelName && record.title !== record.channelName && (
                          <div className="text-[10px] text-white/40 truncate">
                            {record.title}
                          </div>
                        )}
                      </td>

                      {/* Email */}
                      <td className="p-3 text-[#D1FF00] font-mono text-[11px]">
                        {record.contactEmail || '—'}
                      </td>

                      {/* Niche & Subs */}
                      <td className="p-3 text-white/70 text-[11px]">
                        <div>{record.niche || '—'}</div>
                        {typeof record.subscriberCount === 'number' ? (
                          <div className={`text-[10px] font-mono ${record.subscriberCount >= 1000 ? 'text-[#D1FF00]' : 'text-red-400'}`}>
                            {record.subscriberCount.toLocaleString()} subs {record.subscriberCount >= 1000 ? '✓ (>=1k)' : '✗ (<1k)'}
                          </div>
                        ) : record.subscribers ? (
                          <div className="text-[10px] text-white/40">{record.subscribers} subs</div>
                        ) : (
                          <div className="text-[10px] text-amber-400/70 italic">Subs unknown</div>
                        )}
                      </td>

                      {/* Opened Timestamp */}
                      <td className="p-3 text-white/50 text-[10px] whitespace-nowrap">
                        {record.openedAt ? (
                          <span>{new Date(record.openedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                        ) : (
                          '—'
                        )}
                      </td>

                      {/* Lead Verification Link Badge (Requirement 10) */}
                      <td className="p-3 text-center whitespace-nowrap">
                        {record.leadId ? (
                          <button
                            onClick={() => onNavigateToWorkspaceLead && onNavigateToWorkspaceLead(record.leadId!)}
                            className="inline-flex items-center space-x-1 px-2 py-0.5 bg-emerald-500/20 text-emerald-400 border border-emerald-500/50 rounded-2xs text-[10px] font-bold uppercase hover:bg-emerald-500/30"
                            title={`Lead ID: ${record.leadId} • Opportunity Score: ${record.opportunityScore || 90}`}
                          >
                            <ShieldCheck className="w-3 h-3" />
                            <span>Verified Lead</span>
                          </button>
                        ) : record.channelId ? (
                          <span className="inline-flex items-center space-x-1 px-2 py-0.5 bg-cyan-500/20 text-cyan-400 border border-cyan-500/40 rounded-2xs text-[10px] font-bold uppercase">
                            <Award className="w-3 h-3" />
                            <span>Discovered</span>
                          </span>
                        ) : (
                          <span className="text-white/30 text-[10px]">Unscraped</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="p-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end space-x-1">
                          {record.isValidUrl === false || record.status === 'INVALID' ? (
                            <button
                              disabled
                              className="px-2 py-1 bg-white/5 border border-white/10 text-white/30 text-[10px] font-bold uppercase rounded-2xs cursor-not-allowed"
                              title={record.invalidReason || 'Cannot open: URL is missing or invalid'}
                            >
                              Not Openable
                            </button>
                          ) : record.isDuplicate ? (
                            <button
                              disabled
                              className="px-2 py-1 bg-blue-950/20 border border-blue-900/30 text-blue-300/50 text-[10px] font-bold uppercase rounded-2xs cursor-not-allowed"
                              title={`Duplicate of Row #${record.duplicateOfRow} (First occurrence was kept)`}
                            >
                              Duplicate
                            </button>
                          ) : minSubsFilterActive && (record.subscriberStatus === 'BELOW_THRESHOLD' || (typeof record.subscriberCount === 'number' && record.subscriberCount < 1000)) ? (
                            <button
                              disabled
                              className="px-2 py-1 bg-red-950/20 border border-red-900/30 text-red-300/50 text-[10px] font-bold uppercase rounded-2xs cursor-not-allowed"
                              title={`Rejected: ${record.subscriberCount?.toLocaleString() || record.subscribers} subscribers is below 1,000 minimum threshold`}
                            >
                              Below 1k Subs
                            </button>
                          ) : (
                            <button
                              onClick={() => {
                                window.open(targetUrl, '_blank', 'noopener,noreferrer');
                                handleUpdateUrlStatus(record, 'OPENED');
                              }}
                              className="px-2 py-1 bg-[#222] hover:bg-[#D1FF00] hover:text-black border border-white/20 text-white text-[10px] font-bold uppercase rounded-2xs transition-colors"
                              title="Open single tab in browser"
                            >
                              Open Tab
                            </button>
                          )}

                          <button
                            onClick={() => {
                              const textToCopy = targetUrl || record.channelName || '';
                              if (textToCopy) {
                                navigator.clipboard.writeText(textToCopy);
                                showNotification(`Copied to clipboard`);
                              }
                            }}
                            className="p-1 bg-[#181818] hover:bg-white/10 border border-white/10 text-white/50 hover:text-white rounded-2xs"
                            title="Copy link or info"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

        </div>
      )}

      {/* =====================================================================
          MODALS
          ===================================================================== */}
      
      {/* 1. Import Modal (Upload file, paste CSV, paste URLs, Google sheets) */}
      <CsvImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onDatasetParsed={handleDatasetParsed}
      />

      {/* 2. Duplicate Detection Modal */}
      <CsvDuplicateModal
        isOpen={isDuplicateModalOpen}
        existingDataset={existingDuplicateDataset}
        newDatasetName={pendingImportDataset?.name || 'Imported Dataset'}
        newRowCount={pendingImportDataset?.totalUrls || 0}
        onOpenExisting={handleDuplicateOpenExisting}
        onMerge={handleDuplicateMerge}
        onReplace={handleDuplicateReplace}
        onCancel={() => {
          setIsDuplicateModalOpen(false);
          setPendingImportDataset(null);
          setExistingDuplicateDataset(null);
        }}
      />

      {/* 2.5 Diagnostic Audit Modal (Audit missing / invalid records transparently) */}
      {activeDataset && (
        <CsvDiagnosticsModal
          isOpen={isDiagnosticModalOpen}
          onClose={() => setIsDiagnosticModalOpen(false)}
          datasetName={activeDataset.name}
          totalSourceRows={totalSourceRows}
          validUrlsCount={validUrlsCount}
          invalidUrlsCount={invalidUrlsCount}
          duplicateUrlsCount={duplicateUrlsCount}
          uniqueUrlsCount={uniqueUrlsCount}
          records={activeDataset.items}
        />
      )}

      {/* 3. Restart Confirmation Modal */}
      {restartConfirmId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4 font-mono">
          <div className="bg-[#111] border border-amber-500/40 rounded-xs max-w-md w-full p-5 space-y-4 text-white">
            <div className="flex items-center space-x-2 text-amber-400">
              <RotateCcw className="w-5 h-5" />
              <h3 className="text-sm font-bold uppercase tracking-wider">
                Restart Dataset?
              </h3>
            </div>
            <p className="text-xs text-white/70">
              This will reset all opened, failed, and skipped URLs back to <strong>PENDING</strong> status so you can start opening tabs from the beginning.
            </p>
            <div className="flex items-center justify-end space-x-2 pt-2">
              <button
                onClick={() => setRestartConfirmId(null)}
                className="px-3 py-1.5 bg-transparent hover:bg-white/10 border border-white/10 text-white/70 text-xs font-bold uppercase rounded-xs"
              >
                Cancel
              </button>
              <button
                onClick={() => handleRestartDataset(restartConfirmId)}
                className="px-4 py-1.5 bg-amber-500 hover:bg-amber-400 text-black text-xs font-extrabold uppercase tracking-wider rounded-xs"
              >
                Yes, Reset All to Pending
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4 font-mono">
          <div className="bg-[#111] border border-red-600/50 rounded-xs max-w-md w-full p-5 space-y-4 text-white">
            <div className="flex items-center space-x-2 text-red-400">
              <Trash2 className="w-5 h-5" />
              <h3 className="text-sm font-bold uppercase tracking-wider">
                Delete Dataset?
              </h3>
            </div>
            <p className="text-xs text-white/70">
              Are you sure you want to permanently delete this dataset and its tab opening history? This action cannot be undone.
            </p>
            <div className="flex items-center justify-end space-x-2 pt-2">
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="px-3 py-1.5 bg-transparent hover:bg-white/10 border border-white/10 text-white/70 text-xs font-bold uppercase rounded-xs"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDeleteDataset(deleteConfirmId)}
                className="px-4 py-1.5 bg-red-600 hover:bg-red-500 text-white text-xs font-extrabold uppercase tracking-wider rounded-xs"
              >
                Yes, Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
