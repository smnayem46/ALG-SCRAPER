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
  const [pendingImportDataset, setPendingImportDataset] = useState<CsvDataset | null>(null);
  const [existingDuplicateDataset, setExistingDuplicateDataset] = useState<CsvDataset | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [restartConfirmId, setRestartConfirmId] = useState<string | null>(null);

  // Tab Opener Config State
  const [batchSize, setBatchSize] = useState<number>(20);
  const [delayMs, setDelayMs] = useState<number>(600);
  const [currentBatchIndex, setCurrentBatchIndex] = useState<number>(0);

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

  // Detail View Filters & Search
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'OPENED' | 'FAILED' | 'SKIPPED' | 'LEADS'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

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
    if (dataset.batchSize) setBatchSize(dataset.batchSize);
    if (dataset.delayMs) setDelayMs(dataset.delayMs);
    if (typeof dataset.currentBatchIndex === 'number') setCurrentBatchIndex(dataset.currentBatchIndex);
    setStatusFilter('ALL');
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

  // 8. BATCH RUNNER LOGIC (Sequential Opening with Real-time Persistence & Pause)
  const handleOpenBatchSequentially = async (recordsToOpen: CsvDatasetUrlRecord[]) => {
    if (recordsToOpen.length === 0 || !activeDataset) return;

    setIsOpening(true);
    setIsPaused(false);
    isPausedRef.current = false;
    isOpeningRef.current = true;
    setPopupBlockedAlert(false);

    setOpeningTotalInBatch(recordsToOpen.length);
    setOpeningCurrentIndex(0);

    const openedUpdates: { id: string; status: CsvUrlStatus; openedAt: string }[] = [];

    for (let i = 0; i < recordsToOpen.length; i++) {
      // Check if paused or stopped
      if (!isOpeningRef.current) break;

      while (isPausedRef.current) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (!isOpeningRef.current) break;
      }
      if (!isOpeningRef.current) break;

      const record = recordsToOpen[i];
      setOpeningCurrentIndex(i + 1);
      setOpeningCurrentUrl(record.normalizedUrl || record.rawUrl);

      const targetUrl = record.normalizedUrl || record.rawUrl;
      const now = new Date().toISOString();

      try {
        const newWin = window.open(targetUrl, '_blank', 'noopener,noreferrer');
        if (!newWin || newWin.closed || typeof newWin.closed === 'undefined') {
          setPopupBlockedAlert(true);
        }

        // Record opened status immediately
        openedUpdates.push({
          id: record.id,
          status: 'OPENED',
          openedAt: now,
        });

        // Real-time progressive save every item to guarantee no data loss on close/refresh
        await updateCsvUrlStatuses(activeDataset.id, [
          { id: record.id, status: 'OPENED', openedAt: now },
        ]);

        // Optimistically update local active dataset state
        setActiveDataset((prev) => {
          if (!prev) return prev;
          const updatedItems = prev.items.map((it) =>
            it.id === record.id ? { ...it, status: 'OPENED' as CsvUrlStatus, openedAt: now } : it
          );
          const opened = updatedItems.filter((it) => it.status === 'OPENED').length;
          const remaining = updatedItems.length - opened;
          return {
            ...prev,
            items: updatedItems,
            openedCount: opened,
            remainingCount: remaining,
            status: remaining === 0 ? 'COMPLETED' : 'IN_PROGRESS',
          };
        });

        // Delay between tabs
        if (i < recordsToOpen.length - 1) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      } catch (err) {
        console.error('Error opening tab:', err);
        setPopupBlockedAlert(true);
        await updateCsvUrlStatuses(activeDataset.id, [
          { id: record.id, status: 'FAILED', failedReason: 'Browser popup block / error' },
        ]);
      }
    }

    // Refresh datasets list
    const refreshed = await fetchCsvDatasetById(activeDataset.id);
    if (refreshed) {
      setActiveDataset(refreshed);
      setDatasets((prev) => prev.map((d) => (d.id === refreshed.id ? refreshed : d)));
    }

    setIsOpening(false);
    setIsPaused(false);
    isOpeningRef.current = false;
    isPausedRef.current = false;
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
    let list = activeDataset.items;

    // Filter by status
    if (statusFilter === 'PENDING') list = list.filter((it) => it.status === 'PENDING');
    else if (statusFilter === 'OPENED') list = list.filter((it) => it.status === 'OPENED');
    else if (statusFilter === 'FAILED') list = list.filter((it) => it.status === 'FAILED');
    else if (statusFilter === 'SKIPPED') list = list.filter((it) => it.status === 'SKIPPED');
    else if (statusFilter === 'LEADS') list = list.filter((it) => it.leadId || it.channelId);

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
          (it.niche && it.niche.toLowerCase().includes(q))
      );
    }

    return list;
  }, [activeDataset, statusFilter, searchQuery]);

  const totalFiltered = filteredRecords.length;
  const totalBatches = Math.ceil(totalFiltered / batchSize) || 1;
  const pageStartIdx = currentBatchIndex * batchSize;
  const pageEndIdx = Math.min(pageStartIdx + batchSize, totalFiltered);
  const currentBatchRows = filteredRecords.slice(pageStartIdx, pageEndIdx);

  // Resume Target Calculation (Next pending URL index)
  const nextPendingRecord = useMemo(() => {
    if (!activeDataset) return null;
    return activeDataset.items.find((it) => it.status === 'PENDING') || null;
  }, [activeDataset]);

  // Open Next Batch of Pending URLs
  const handleOpenNextBatch = () => {
    if (!activeDataset) return;
    const pendingList = activeDataset.items.filter((it) => it.status === 'PENDING');
    const batchToOpen = pendingList.slice(0, batchSize);
    handleOpenBatchSequentially(batchToOpen);
  };

  // Open All Remaining Pending URLs
  const handleOpenAllRemaining = () => {
    if (!activeDataset) return;
    const pendingList = activeDataset.items.filter((it) => it.status === 'PENDING');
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
      `"${(it.subscribers || '').replace(/"/g, '""')}"`,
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
        subscribers: r.subscribers || '',
        publishedDate: '2026-08-01',
        relativeDate: 'Recent',
        viewCount: 150000,
        viewCountFormatted: '150K',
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
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="text-white font-bold">
                  {activeDataset.totalUrls} Total URLs
                </span>
                <span className="text-white/40">•</span>
                <span className="text-[#D1FF00] font-bold">
                  ✓ {activeDataset.openedCount} Opened
                </span>
                <span className="text-white/40">•</span>
                <span className="text-amber-400 font-bold">
                  ⏳ {activeDataset.remainingCount} Remaining
                </span>
                {activeDataset.items.some((it) => it.leadId || it.channelId) && (
                  <>
                    <span className="text-white/40">•</span>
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
                <span>Continue Next Batch ({Math.min(batchSize, activeDataset.remainingCount)} Tabs)</span>
              </button>
            </div>
          )}

          {/* Batch Config Controls Bar: Preset Tab Limit (20, 30, 40, 50), Delay, Delay Options */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#111] p-3.5 border border-white/10 rounded-xs text-xs">
            {/* 1. PRESET TAB LIMIT OPTION SELECTOR (20, 30, 40, 50 Tabs) */}
            <div className="md:col-span-2">
              <label className="text-[10px] uppercase text-[#D1FF00] block font-bold mb-1">
                Select Tabs Per Batch (20, 30, 40, 50)
              </label>
              <div className="flex items-center space-x-1.5">
                {[20, 30, 40, 50].map((limit) => (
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
              <div className="flex items-center space-x-2 text-xs uppercase font-bold text-white">
                <span className="text-[#D1FF00]">
                  BATCH {currentBatchIndex + 1} OF {totalBatches}
                </span>
                <span className="text-white/40">|</span>
                <span className="text-white">
                  {currentBatchRows.length} ROWS IN CURRENT PAGE
                </span>
              </div>
              <p className="text-[11px] text-white/50">
                Viewing rows <strong>#{pageStartIdx + 1}</strong> to <strong>#{pageEndIdx}</strong> of {totalFiltered} filtered.
              </p>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* OPEN CURRENT PAGE BATCH */}
              <button
                onClick={() => handleOpenBatchSequentially(currentBatchRows)}
                disabled={isOpening || currentBatchRows.length === 0}
                className="px-4 py-2.5 bg-[#D1FF00] hover:bg-white disabled:opacity-40 text-black font-extrabold uppercase tracking-wider text-xs rounded-xs shadow-[0_0_12px_rgba(209,255,0,0.35)] transition-all flex items-center space-x-2"
                title={`Open ${currentBatchRows.length} browser tabs`}
              >
                <ExternalLink className="w-4 h-4" />
                <span>OPEN CURRENT BATCH ({currentBatchRows.length} TABS)</span>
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
                  <span>OPEN ALL REMAINING ({activeDataset.remainingCount})</span>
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
                  { key: 'ALL', label: 'All', count: activeDataset.items.length },
                  {
                    key: 'PENDING',
                    label: 'Pending',
                    count: activeDataset.items.filter((i) => i.status === 'PENDING').length,
                  },
                  {
                    key: 'OPENED',
                    label: 'Opened',
                    count: activeDataset.items.filter((i) => i.status === 'OPENED').length,
                  },
                  {
                    key: 'FAILED',
                    label: 'Failed',
                    count: activeDataset.items.filter((i) => i.status === 'FAILED').length,
                  },
                  {
                    key: 'SKIPPED',
                    label: 'Skipped',
                    count: activeDataset.items.filter((i) => i.status === 'SKIPPED').length,
                  },
                  {
                    key: 'LEADS',
                    label: 'Verified Leads',
                    count: activeDataset.items.filter((i) => i.leadId || i.channelId).length,
                  },
                ] as const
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
                      : 'bg-[#141414] text-white/60 hover:text-white border border-white/10'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-[10px] px-1 py-0.2 rounded-2xs ${
                      statusFilter === tab.key ? 'bg-black text-[#D1FF00]' : 'bg-white/10 text-white/50'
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

          {/* Interactive URL Data Table */}
          <div className="border border-white/10 rounded-xs overflow-x-auto bg-[#0A0A0A]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#141414] text-white/60 uppercase font-bold tracking-wider border-b border-white/10 text-[10px]">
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
                  const targetUrl = record.normalizedUrl || record.rawUrl;

                  return (
                    <tr
                      key={record.id}
                      className={`hover:bg-white/5 transition-colors ${
                        isOpened ? 'bg-[#D1FF00]/5' : isFailed ? 'bg-red-950/20' : ''
                      }`}
                    >
                      {/* Row number */}
                      <td className="p-3 text-center text-white/40 font-mono text-[11px]">
                        #{record.rowNumber}
                      </td>

                      {/* Status Selector Dropdown / Badge */}
                      <td className="p-3">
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
                      </td>

                      {/* URL with Canonical info */}
                      <td className="p-3 max-w-[260px]">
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
                        </div>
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
                        {record.subscribers && (
                          <div className="text-[10px] text-white/40">{record.subscribers} subs</div>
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

                          <button
                            onClick={() => {
                              navigator.clipboard.writeText(targetUrl);
                              showNotification(`Copied URL to clipboard`);
                            }}
                            className="p-1 bg-[#181818] hover:bg-white/10 border border-white/10 text-white/50 hover:text-white rounded-2xs"
                            title="Copy single URL"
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
