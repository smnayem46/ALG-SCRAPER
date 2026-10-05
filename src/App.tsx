import React, { useState, useMemo, useEffect } from 'react';
import { Header } from './components/Header';
import { InputSection } from './components/InputSection';
import { FilterBar } from './components/FilterBar';
import { SimilarChannelFinder } from './components/SimilarChannelFinder';
import { AnalyticsCards } from './components/AnalyticsCards';
import { TabOpenerBar } from './components/TabOpenerBar';
import { CsvTabOpenerSection } from './components/CsvTabOpenerSection';
import { VideoTable } from './components/VideoTable';
import { ExportBar } from './components/ExportBar';
import { TrackingDashboard } from './components/TrackingDashboard';
import { SessionBanner } from './components/SessionBanner';
import { ChannelHistoryModal } from './components/ChannelHistoryModal';
import { GlobalDiscoveryEngine } from './components/GlobalDiscoveryEngine';

import { YouTubeVideo, FilterConfig, ActivityLogItem } from './types';
import { SAMPLE_YOUTUBE_VIDEOS } from './utils/sampleData';
import { filterVideos, getDefaultDateRange } from './utils/youtubeParser';
import {
  loadSavedSession,
  saveCurrentSession,
  clearSavedSessionStorage,
  SavedSessionData,
  getRememberedChannels,
  getRememberedChannelKeysSet,
  addChannelsToMemory,
  normalizeChannelKey,
} from './utils/sessionStorage';

const LOGS_STORAGE_KEY = 'yt_scraper_activity_logs_v1';

const INITIAL_ACTIVITY_LOGS: ActivityLogItem[] = [
  {
    id: 'log_init_1',
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    type: 'scrape',
    title: 'Workspace Initialized',
    details: 'Newly loaded clean workspace session.',
  },
];

export default function App() {
  const { startDate: defaultStart, endDate: defaultEnd } = getDefaultDateRange();

  // Navigation State - Default to Discovery Engine
  const [activeTab, setActiveTab] = useState<'discovery' | 'workspace' | 'csvOpener' | 'dashboard'>('discovery');

  // Saved Session Backup State
  const [savedSession, setSavedSession] = useState<SavedSessionData | null>(() => loadSavedSession());

  // Activity History State with LocalStorage Persistence
  const [activityLogs, setActivityLogs] = useState<ActivityLogItem[]>(() => {
    try {
      const saved = localStorage.getItem(LOGS_STORAGE_KEY);
      return saved ? JSON.parse(saved) : INITIAL_ACTIVITY_LOGS;
    } catch {
      return INITIAL_ACTIVITY_LOGS;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(LOGS_STORAGE_KEY, JSON.stringify(activityLogs));
    } catch {
      // ignore localstorage quota errors
    }
  }, [activityLogs]);

  const addLog = (
    type: ActivityLogItem['type'],
    title: string,
    details: string
  ) => {
    const newItem: ActivityLogItem = {
      id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      type,
      title,
      details,
    };
    setActivityLogs((prev) => [newItem, ...prev.slice(0, 99)]); // Keep last 100 entries
  };

  const handleClearLogs = () => {
    setActivityLogs([]);
    try {
      localStorage.removeItem(LOGS_STORAGE_KEY);
    } catch {}
  };

  const handleAddManualLog = (title: string, details: string) => {
    addLog('filter', title, details);
  };

  // Channel History Memory Modal State
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [rememberedCount, setRememberedCount] = useState<number>(() => getRememberedChannels().length);

  const refreshHistoryCount = () => {
    setRememberedCount(getRememberedChannels().length);
  };

  // 1. All Scraped / Loaded Videos State (Newly Loaded Empty State by Default)
  const [videos, setVideos] = useState<YouTubeVideo[]>([]);

  // 2. Filter Configuration State (Default: 2 Months Ago, Exclude Live, Unique Channel ON, English Only ON, Remember Past Scrapes ON)
  const [filterConfig, setFilterConfig] = useState<FilterConfig>({
    presetRange: '2months',
    startDate: defaultStart, // 2026-06-09
    endDate: defaultEnd,     // 2026-08-09
    excludeLiveStreams: true, // EXCLUDE LIVE STREAMS BY DEFAULT!
    uniqueChannel: true,      // NO DUPLICATE CHANNELS BY DEFAULT!
    uniqueChannelStrategy: 'highest_views',
    englishOnly: true,        // ENGLISH LANGUAGE & NO BD/IN REGIONAL CONTENT BY DEFAULT!
    excludePreviouslyScraped: true, // REMEMBER & EXCLUDE CHANNELS SCRAPED IN PAST SESSIONS!
    selectedTiers: ['mega', 'high', 'mid', 'micro'],
    minViews: 0,
    maxViews: Infinity,
    searchKeyword: '',
    selectedNiche: 'All',
  });

  // Auto-Save Working Session whenever videos or filters update
  useEffect(() => {
    if (videos.length > 0) {
      saveCurrentSession(videos, filterConfig, activityLogs);
      setSavedSession(loadSavedSession());
      refreshHistoryCount();
    }
  }, [videos, filterConfig, activityLogs]);

  // Session Handlers
  const handleRestoreSession = () => {
    const loaded = loadSavedSession();
    if (loaded && loaded.videos.length > 0) {
      setVideos(loaded.videos);
      if (loaded.filterConfig) setFilterConfig(loaded.filterConfig);
      if (loaded.activityLogs) setActivityLogs(loaded.activityLogs);
      addLog('system', 'Session Restored', `Restored previous work session with ${loaded.videos.length} videos where you left off.`);
    }
  };

  const handleStartFreshSession = () => {
    setVideos([]);
    addLog('system', 'Fresh Workspace', 'Cleared workspace to start a newly loaded session.');
  };

  const handleClearSavedBackup = () => {
    clearSavedSessionStorage();
    setSavedSession(null);
    addLog('system', 'Saved Session Cleared', 'Removed stored session backup from local storage.');
  };

  // 3. Computed Filtered Results & Statistics
  const { filtered: filteredVideos, stats } = useMemo(() => {
    return filterVideos(videos, filterConfig);
  }, [videos, filterConfig]);

  // Unique channel count in filtered set
  const uniqueChannelsCount = useMemo(() => {
    const set = new Set(filteredVideos.map((v) => v.channelName.toLowerCase()));
    return set.size;
  }, [filteredVideos]);

  // Selected videos subset
  const selectedVideos = useMemo(() => {
    return filteredVideos.filter((v) => v.selected);
  }, [filteredVideos]);

  const isAllSelected = useMemo(() => {
    return filteredVideos.length > 0 && filteredVideos.every((v) => v.selected);
  }, [filteredVideos]);

  // Handlers
  const handleAddVideos = (newVideos: YouTubeVideo[], replaceExisting = false) => {
    if (!newVideos || newVideos.length === 0) return;

    // 1. Add all new channels to persistent memory history
    addChannelsToMemory(newVideos);
    refreshHistoryCount();

    if (replaceExisting) {
      setVideos(newVideos);
      addLog('scrape', 'Extracted New Batch', `Loaded ${newVideos.length} YouTube creator videos.`);
    } else {
      // Append while deduplicating by video ID AND remembered channel history
      setVideos((prev) => {
        const existingIds = new Set(prev.map((v) => v.id));
        const existingChannelKeys = new Set(
          prev.flatMap((v) => [
            normalizeChannelKey(v.channelName),
            v.channelUrl ? normalizeChannelKey(v.channelUrl) : '',
          ]).filter(Boolean)
        );

        const rememberedSet = getRememberedChannelKeysSet();
        let skippedDuplicateChannels = 0;
        const toAdd: YouTubeVideo[] = [];

        for (const v of newVideos) {
          if (existingIds.has(v.id)) continue;

          const nameKey = normalizeChannelKey(v.channelName);
          const urlKey = v.channelUrl ? normalizeChannelKey(v.channelUrl) : '';

          const isAlreadyInSession = (nameKey && existingChannelKeys.has(nameKey)) || (urlKey && existingChannelKeys.has(urlKey));
          const isPreviouslyScraped = (nameKey && rememberedSet.has(nameKey)) || (urlKey && rememberedSet.has(urlKey));

          if (filterConfig.excludePreviouslyScraped && (isAlreadyInSession || isPreviouslyScraped)) {
            skippedDuplicateChannels++;
            continue;
          }

          toAdd.push(v);
          if (nameKey) existingChannelKeys.add(nameKey);
          if (urlKey) existingChannelKeys.add(urlKey);
        }

        if (toAdd.length > 0) {
          addLog(
            'scrape',
            'Appended Extracted Videos',
            `Added ${toAdd.length} new unique creator videos.${
              skippedDuplicateChannels > 0 ? ` Filtered out ${skippedDuplicateChannels} duplicate/previously scraped channels.` : ''
            }`
          );
        } else if (skippedDuplicateChannels > 0) {
          addLog(
            'filter',
            'Duplicate Channels Blocked',
            `Filtered out all ${skippedDuplicateChannels} incoming videos because those channels were previously scraped.`
          );
        }

        return [...toAdd, ...prev];
      });
    }
  };

  const handleToggleSelectVideo = (id: string) => {
    setVideos((prev) =>
      prev.map((v) => (v.id === id ? { ...v, selected: !v.selected } : v))
    );
  };

  const handleToggleSelectAll = () => {
    const nextState = !isAllSelected;
    const filteredIds = new Set(filteredVideos.map((v) => v.id));
    setVideos((prev) =>
      prev.map((v) => (filteredIds.has(v.id) ? { ...v, selected: nextState } : v))
    );
  };

  const handleSelectCount = (count: number) => {
    const targetIds = new Set(filteredVideos.slice(0, count).map((v) => v.id));
    setVideos((prev) =>
      prev.map((v) => ({ ...v, selected: targetIds.has(v.id) }))
    );
  };

  const handleRemoveVideo = (id: string) => {
    setVideos((prev) => prev.filter((v) => v.id !== id));
  };

  const handleResetFilters = () => {
    setFilterConfig({
      presetRange: '2months',
      startDate: defaultStart,
      endDate: defaultEnd,
      excludeLiveStreams: true,
      uniqueChannel: true,
      uniqueChannelStrategy: 'highest_views',
      englishOnly: true,
      selectedTiers: ['mega', 'high', 'mid', 'micro'],
      minViews: 0,
      maxViews: Infinity,
      searchKeyword: '',
      selectedNiche: 'All',
      excludePreviouslyScraped: false,
    });
    addLog('filter', 'Filters Reset', 'Reset all date, English language, live stream, and tier filters to defaults.');
  };

  const handleResetAll = () => {
    setVideos([]);
    handleResetFilters();
    addLog('reset', 'Session Cleared', 'Cleared all extracted video records.');
  };

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-white font-sans selection:bg-[#D1FF00] selection:text-black pb-12">
      {/* App Header */}
      <Header
        totalScraped={videos.length}
        finalCount={filteredVideos.length}
        uniqueChannelsCount={uniqueChannelsCount}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onReset={handleResetAll}
        onLoadSample={() => handleAddVideos(SAMPLE_YOUTUBE_VIDEOS, true)}
        hasSavedSession={!!savedSession}
        onRestoreSession={handleRestoreSession}
      />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        
        {/* Session Status & Restore Banner */}
        <SessionBanner
          currentVideoCount={videos.length}
          savedSession={savedSession}
          onRestoreSession={handleRestoreSession}
          onStartFresh={handleStartFreshSession}
          onLoadSample={() => handleAddVideos(SAMPLE_YOUTUBE_VIDEOS, true)}
          onClearSavedSession={handleClearSavedBackup}
          onOpenHistoryModal={() => setIsHistoryModalOpen(true)}
          rememberedChannelsCount={rememberedCount}
        />
        
        {/* Render Views based on activeTab */}
        {activeTab === 'discovery' ? (
          <GlobalDiscoveryEngine />
        ) : activeTab === 'dashboard' ? (
          <TrackingDashboard
            scrapedVideos={videos}
            filteredVideos={filteredVideos}
            stats={stats}
            activityLogs={activityLogs}
            onClearLogs={handleClearLogs}
            onAddManualLog={handleAddManualLog}
            onSwitchTab={setActiveTab}
          />
        ) : activeTab === 'csvOpener' ? (
          <div className="space-y-6">
            <CsvTabOpenerSection
              onImportToWorkspace={(imported) => {
                handleAddVideos(imported);
                setActiveTab('workspace');
              }}
              onNavigateToWorkspaceLead={() => {
                setActiveTab('discovery');
              }}
            />
          </div>
        ) : (
          <>
            {/* Scraper & Input Section */}
            <InputSection onAddVideos={handleAddVideos} />

            {/* Filter Controls (2-Month Date Range, Live Stream Exclusion, Unique Channel, View Tiers, Niches) */}
            <FilterBar
              config={filterConfig}
              onChangeConfig={(newCfg) => {
                setFilterConfig(newCfg);
              }}
              onResetFilters={handleResetFilters}
              filteredCount={filteredVideos.length}
              totalScraped={videos.length}
              onOpenHistoryModal={() => setIsHistoryModalOpen(true)}
              rememberedChannelsCount={rememberedCount}
            />

            {/* Similar Channel Finder & Google Sheets Seed Import */}
            <SimilarChannelFinder
              scrapedVideos={videos}
              onAddSampleVideos={handleAddVideos}
              selectedNiche={filterConfig.selectedNiche || 'All'}
              onSelectNiche={(niche) => {
                setFilterConfig((prev) => ({ ...prev, selectedNiche: niche }));
                addLog('filter', 'Niche Selected', `Filtered view by target niche: ${niche}`);
              }}
            />

            {/* Analytics & Exclusion Breakdown Cards */}
            <AnalyticsCards stats={stats} videos={filteredVideos} />

            {/* Tab Opener Batch Controls */}
            <TabOpenerBar
              selectedVideos={selectedVideos}
              allFilteredVideos={filteredVideos}
              onToggleSelectAll={handleToggleSelectAll}
              isAllSelected={isAllSelected}
              onSelectCount={handleSelectCount}
            />

            {/* Dedicated CSV & Google Sheets Import / Batch Tab Opener Section */}
            <CsvTabOpenerSection
              onImportToWorkspace={handleAddVideos}
            />

            {/* Video Results Data Table */}
            <VideoTable
              videos={filteredVideos}
              onToggleSelectVideo={handleToggleSelectVideo}
              onRemoveVideo={handleRemoveVideo}
              uniqueChannelEnabled={filterConfig.uniqueChannel}
              searchKeyword={filterConfig.searchKeyword}
            />

            {/* Structured CSV & Google Sheets Export Section */}
            <ExportBar videos={filteredVideos} selectedVideos={selectedVideos} />
          </>
        )}

      </main>

      {/* Remembered Scraped Channels History Manager Modal */}
      <ChannelHistoryModal
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
        onHistoryUpdated={refreshHistoryCount}
      />
    </div>
  );
}


