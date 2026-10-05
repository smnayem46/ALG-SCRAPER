import React, { useState, useEffect } from 'react';
import {
  Play,
  Pause,
  Square,
  Globe,
  Cpu,
  RefreshCw,
  Download,
  Plus,
  Terminal,
  Search,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Mail,
  ExternalLink,
  Zap,
  Sliders,
  FileSpreadsheet,
  FileJson,
  Copy,
  Check,
  TrendingUp,
  Clock,
  Grid,
  List,
  X,
  Flame,
  Users,
  LayoutDashboard,
  Settings as SettingsIcon,
  Activity as ActivityIcon,
  ChevronRight,
  ChevronLeft,
  Tv,
  CheckSquare,
  ShieldAlert,
  ShieldCheck,
  GitFork,
  Loader2,
  Sparkles,
  Bot,
  MessageSquare,
  Radio,
  Layers,
  Trash2,
  RotateCcw,
} from 'lucide-react';
import {
  DiscoveryKeyword,
  DiscoveryWorker,
  DiscoveryCreator,
  EngineStats,
  DiscoveryLog,
  CountryLeadStat,
  LeadSettings,
  DiscoveryEngineMode,
} from '../types';
import { RecommendationGraphView } from './RecommendationGraphView';
import { DataAuditDashboard } from './DataAuditDashboard';
import { TestScrapeModal } from './TestScrapeModal';
import { GeminiChatbot } from './GeminiChatbot';
import { ScrapingHud } from './ScrapingHud';
import { safeFetchJson } from '../utils/api';
import { getAccessToken, googleSignIn } from '../lib/googleAuth';
import {
  fetchAllStoredCreators,
  generateCompleteCreatorsCsv,
  generateCompleteCreatorsTsv,
  triggerCsvDownload,
  triggerJsonDownload,
  exportCreatorsToGoogleSheet,
  COMPLETE_CREATOR_EXPORT_HEADERS,
} from '../services/completeDatasetExporter';

interface GlobalDiscoveryEngineProps {
  onImportToWorkspace?: (creators: DiscoveryCreator[]) => void;
}

const getWorkerStateBadge = (state?: string, status?: string) => {
  const active = (state || status || 'IDLE').toUpperCase();
  switch (active) {
    case 'READING_CHANNEL':
      return { label: 'Reading Channel', bg: 'bg-blue-500/15 text-blue-400 border-blue-500/40 animate-pulse' };
    case 'VERIFYING_DATA':
    case 'VALIDATING_DATA':
      return { label: 'Verifying Data', bg: 'bg-purple-500/15 text-purple-400 border-purple-500/40 animate-pulse' };
    case 'VALIDATING':
      return { label: 'Validating Criteria', bg: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/40 animate-pulse' };
    case 'VERIFYING_CHANNEL':
      return { label: 'Verifying Channel', bg: 'bg-blue-600/15 text-blue-300 border-blue-500/40 animate-pulse' };
    case 'CHECKING_DESCRIPTION':
      return { label: 'Checking Description', bg: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/40 animate-pulse' };
    case 'CHECKING_VIDEOS':
      return { label: 'Checking Videos', bg: 'bg-sky-500/15 text-sky-400 border-sky-500/40 animate-pulse' };
    case 'SEARCHING':
      return { label: 'Searching YouTube', bg: 'bg-amber-500/15 text-amber-400 border-amber-500/40 animate-pulse' };
    case 'READING_RESULTS':
      return { label: 'Reading Results', bg: 'bg-yellow-500/15 text-yellow-400 border-yellow-500/40 animate-pulse' };
    case 'QUALIFYING':
      return { label: 'Qualifying Lead', bg: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40 animate-pulse' };
    case 'SAVING':
    case 'RECORDING':
      return { label: 'Saving Record', bg: 'bg-lime-500/15 text-lime-400 border-lime-500/40' };
    case 'OPENING_PAGE':
    case 'OPENING_VIDEO':
      return { label: 'Opening Page', bg: 'bg-zinc-800 text-zinc-300 border-zinc-700' };
    case 'RUNNING':
      return { label: 'Active Scraping', bg: 'bg-amber-500/15 text-amber-400 border-amber-500/40 animate-pulse' };
    case 'ERROR':
    case 'BLOCKED':
      return { label: active, bg: 'bg-rose-500/15 text-rose-400 border-rose-500/40' };
    case 'PAUSED':
      return { label: 'Paused', bg: 'bg-zinc-800 text-zinc-400 border-zinc-700' };
    case 'IDLE':
    default:
      return { label: 'Idle / Ready', bg: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' };
  }
};

export const GlobalDiscoveryEngine: React.FC<GlobalDiscoveryEngineProps> = ({
  onImportToWorkspace,
}) => {
  // Navigation & View Mode States
  const [activeTab, setActiveTab] = useState<
    | 'overview'
    | 'graph'
    | 'audit'
    | 'local_setup'
    | 'leads'
    | 'channels'
    | 'keywords'
    | 'workers'
    | 'activity'
    | 'settings'
    | 'gemini_copilot'
  >('overview');

  const [isChatDrawerOpen, setIsChatDrawerOpen] = useState(false);
  const [chatSelectedCreator, setChatSelectedCreator] = useState<any>(null);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [channelViewMode, setChannelViewMode] = useState<'cards' | 'table'>('cards');
  const [keywordFilterTab, setKeywordFilterTab] = useState<
    'all' | 'RUNNING' | 'PENDING' | 'COMPLETED' | 'FAILED'
  >('all');

  // Engine Stats State
  const [stats, setStats] = useState<EngineStats>({
    status: 'IDLE',
    effectiveState: 'IDLE',
    mode: 'HYBRID',
    browserMode: 'live',
    maxWorkers: 8,
    activeWorkers: 0,
    activeSearches: 0,
    queuedKeywords: 0,
    completedKeywords: 0,
    channelsDiscovered: 0,
    qualifiedLeads: 0,
    videosProcessed: 0,
    newChannels: 0,
    excludedIndia: 0,
    excludedBangladesh: 0,
    unknownLocationCount: 0,
    errorsCount: 0,
    lastCycleAt: new Date().toISOString(),
  });

  // Data Collections
  const [keywords, setKeywords] = useState<DiscoveryKeyword[]>([]);
  const [workers, setWorkers] = useState<DiscoveryWorker[]>([]);
  const [creators, setCreators] = useState<DiscoveryCreator[]>([]);
  const [countryStats, setCountryStats] = useState<CountryLeadStat[]>([]);
  const [leadSettings, setLeadSettings] = useState<LeadSettings>({
    minSubscribers: 1000,
    maxSubscribers: 1000000,
    minAvgViews: 500,
    minOpportunityScore: 50,
    requireEmail: false,
    maxDaysSinceLastUpload: 90,
  });
  const [logs, setLogs] = useState<DiscoveryLog[]>([]);

  // Form states
  const [newKeywordInput, setNewKeywordInput] = useState('');
  const [newKeywordNiche, setNewKeywordNiche] = useState('Tech & Media');
  const [newKeywordRegion, setNewKeywordRegion] = useState('Global');
  const [bulkKeywordModal, setBulkKeywordModal] = useState(false);
  const [bulkText, setBulkText] = useState('');

  // Channel & Leads Filters
  const [channelSearch, setChannelSearch] = useState('');
  const [selectedCountry, setSelectedCountry] = useState('All');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [minScore, setMinScore] = useState(0);
  const [hasEmailOnly, setHasEmailOnly] = useState(false);
  const [leadOnlyFilter, setLeadOnlyFilter] = useState(false);
  const [opportunitySort, setOpportunitySort] = useState<'score' | 'views' | 'subs' | 'recent'>('score');

  // Activity Feed settings
  const [isFeedPaused, setIsFeedPaused] = useState(false);
  const [logFilterWorker, setLogFilterWorker] = useState('All');
  const [logFilterLevel, setLogFilterLevel] = useState('All');

  // Interactive Action states
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedSeq, setCopiedSeq] = useState(false);
  const [copiedCd, setCopiedCd] = useState(false);
  const [copiedNode, setCopiedNode] = useState(false);
  const [isExpanding, setIsExpanding] = useState(false);
  const [cloudCycleRunning, setCloudCycleRunning] = useState(false);
  const [savingLeadSettings, setSavingLeadSettings] = useState(false);

  // Worker Pool Count Control State
  const [desiredWorkers, setDesiredWorkers] = useState<number>(8);
  const [isApplyingWorkers, setIsApplyingWorkers] = useState<boolean>(false);

  // Creator Selection & Toolbar State
  const [selectedCreatorIds, setSelectedCreatorIds] = useState<Set<string>>(new Set());
  const [isRestoreModalOpen, setIsRestoreModalOpen] = useState(false);
  const [savedRunsList, setSavedRunsList] = useState<any[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [isDeletingSelected, setIsDeletingSelected] = useState(false);
  const [isDeletingAll, setIsDeletingAll] = useState(false);
  const [recoveryStatus, setRecoveryStatus] = useState<any>(null);
  const [isRestoringRun, setIsRestoringRun] = useState(false);

  const handleToggleSelectCreator = (id: string) => {
    setSelectedCreatorIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectAllCreators = () => {
    if (selectedCreatorIds.size === creators.length && creators.length > 0) {
      setSelectedCreatorIds(new Set());
    } else {
      setSelectedCreatorIds(new Set(creators.map((c) => c.channelId || c.id)));
    }
  };

  const handleExportSelectedCSV = () => {
    const selectedCreators = creators.filter((c) => selectedCreatorIds.has(c.channelId || c.id));
    if (selectedCreators.length === 0) return;

    const csv = generateCompleteCreatorsCsv(selectedCreators);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    const filename = `selected_creators_${timestamp}.csv`;
    triggerCsvDownload(csv, filename);
  };

  const handleDeleteSelectedCreators = async () => {
    if (selectedCreatorIds.size === 0) return;
    const count = selectedCreatorIds.size;
    if (!window.confirm(`Remove ${count} selected creator(s) from current session?\n(Note: The persistent SQLite database remains 100% intact.)`)) {
      return;
    }
    setIsDeletingSelected(true);
    try {
      const channelIds = Array.from(selectedCreatorIds);
      await safeFetchJson('/api/discovery/creators/delete-selected', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelIds }),
      });
      setCreators((prev) => prev.filter((c) => !selectedCreatorIds.has(c.channelId || c.id)));
      setSelectedCreatorIds(new Set());
    } catch (e) {
      console.error('Delete selected failed:', e);
    } finally {
      setIsDeletingSelected(false);
    }
  };

  const handleDeleteAllCreators = async () => {
    if (creators.length === 0) return;
    if (!window.confirm(`Clear all ${creators.length} creator(s) from current session?\n(Note: The persistent SQLite database remains 100% intact.)`)) {
      return;
    }
    setIsDeletingAll(true);
    try {
      await safeFetchJson('/api/discovery/creators/delete-all', {
        method: 'POST',
      });
      setCreators([]);
      setSelectedCreatorIds(new Set());
    } catch (e) {
      console.error('Delete all failed:', e);
    } finally {
      setIsDeletingAll(false);
    }
  };

  const handleOpenRestoreModal = async () => {
    setIsRestoreModalOpen(true);
    setLoadingRuns(true);
    try {
      const data = await safeFetchJson<any>('/api/discovery/runs');
      if (data?.runs) {
        setSavedRunsList(data.runs);
      }
    } catch (e) {
      console.error('Failed to load runs:', e);
    } finally {
      setLoadingRuns(false);
    }
  };

  const handleRestoreRun = async (runId: string) => {
    setIsRestoringRun(true);
    try {
      const res = await safeFetchJson<any>('/api/discovery/runs/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId }),
      });
      if (res?.creators && Array.isArray(res.creators)) {
        setCreators(res.creators);
        setSelectedCreatorIds(new Set());
        setIsRestoreModalOpen(false);
      }
    } catch (e) {
      console.error('Failed to restore run:', e);
    } finally {
      setIsRestoringRun(false);
    }
  };

  const handleRestoreAllHistorical = async () => {
    if (!window.confirm('Restore all historical creator records from SQLite database into current session workspace?')) {
      return;
    }
    setIsRestoringRun(true);
    try {
      const res = await safeFetchJson<any>('/api/discovery/restore-historical', {
        method: 'POST',
      });
      if (res?.creators && Array.isArray(res.creators)) {
        setCreators(res.creators);
        setSelectedCreatorIds(new Set());
        setIsRestoreModalOpen(false);
      }
    } catch (e) {
      console.error('Failed to restore historical records:', e);
    } finally {
      setIsRestoringRun(false);
    }
  };

  const handleRestoreInterruptedDiscovery = async () => {
    setIsRestoringRun(true);
    try {
      await safeFetchJson('/api/discovery/recovery/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      await fetchData();
    } catch (e) {
      console.error(e);
    } finally {
      setIsRestoringRun(false);
    }
  };

  const handleStartNewDiscovery = async () => {
    setIsRestoringRun(true);
    try {
      await safeFetchJson('/api/discovery/recovery/start-new', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      await fetchData();
    } catch (e) {
      console.error(e);
    } finally {
      setIsRestoringRun(false);
    }
  };

  // Test Mode & Clear Demo Data State
  const [isPurgingData, setIsPurgingData] = useState(false);
  const [isTestModeRunning, setIsTestModeRunning] = useState(false);
  const [testKwInput, setTestKwInput] = useState('travel vlog Germany');
  const [showTestModal, setShowTestModal] = useState(false);

  const handleClearDemoData = async () => {
    if (!window.confirm('Clear all synthetic/demo records from the database?')) return;
    setIsPurgingData(true);
    try {
      await fetch('/api/discovery/clear-demo-data', { method: 'POST' });
      await fetchData();
    } catch (e) {
      console.error(e);
    } finally {
      setIsPurgingData(false);
    }
  };

  const handleSetMode = async (newMode: DiscoveryEngineMode) => {
    try {
      const data = await safeFetchJson<{ success: boolean }>('/api/discovery/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: newMode }),
      });
      if (data?.success) {
        setStats((prev) => ({ ...prev, mode: newMode }));
      }
    } catch (err) {
      console.error('Failed to set discovery mode:', err);
    }
  };

  const handleRunTestKeyword = async () => {
    setIsTestModeRunning(true);
    try {
      const data = await safeFetchJson<{ success: boolean; error?: string }>('/api/discovery/run-test-keyword', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyword: testKwInput }),
      });
      if (!data?.success) {
        setStartErrorBanner(data?.error || 'Failed to start test mode');
      } else {
        setShowTestModal(false);
        await fetchData();
      }
    } catch (e: any) {
      setStartErrorBanner(e.message || 'Error executing test mode');
    } finally {
      setIsTestModeRunning(false);
    }
  };

  useEffect(() => {
    if (stats.maxWorkers && !isApplyingWorkers) {
      setDesiredWorkers(stats.maxWorkers);
    }
  }, [stats.maxWorkers]);

  const handleApplyWorkerCount = async (targetCount?: number) => {
    const count = targetCount ?? desiredWorkers;
    setIsApplyingWorkers(true);
    try {
      await fetch('/api/discovery/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxWorkers: count }),
      });
      await fetchData();
    } catch (e) {
      console.error('Error setting worker count:', e);
    } finally {
      setIsApplyingWorkers(false);
    }
  };

  const handleRestartWorkerPool = async () => {
    try {
      await fetch('/api/discovery/workers/restart', { method: 'POST' });
      await fetchData();
    } catch (e) {
      console.error('Error restarting worker pool:', e);
    }
  };

  const renderWorkerControlSection = () => (
    <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-lime-400">
            <Cpu className="w-4 h-4 text-lime-400" /> BROWSER SWARM WORKER POOL CONTROL
          </div>
          <h2 className="text-base font-black text-white mt-1">
            Dynamic Worker Count ({stats.activeWorkers} Connected / {stats.maxWorkers} Target)
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Configure target parallel Chrome browser workers. Connected local agents scale instance count dynamically without manual restart.
          </p>
        </div>

        {/* Connection Status Pill */}
        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1.5 rounded-full text-xs font-black border flex items-center gap-2 ${
              stats.activeWorkers === stats.maxWorkers && stats.activeWorkers > 0
                ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                : stats.activeWorkers > 0
                ? 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                : 'bg-rose-500/20 text-rose-400 border-rose-500/40'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-current animate-ping shrink-0" />
            {stats.activeWorkers === stats.maxWorkers && stats.activeWorkers > 0
              ? `🟢 ALL ${stats.activeWorkers} WORKERS CONNECTED`
              : stats.activeWorkers > 0
              ? `🟡 ${stats.activeWorkers} CONNECTED (${stats.maxWorkers - stats.activeWorkers} STARTING/SCALING)`
              : `🔴 0 LOCAL WORKERS CONNECTED (AGENT DISCONNECTED)`}
          </span>
        </div>
      </div>

      {/* Stepper & Preset Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        {/* Stepper + Input */}
        <div className="lg:col-span-5 space-y-2">
          <label className="block text-xs font-bold text-zinc-300 uppercase tracking-wider">
            Worker Count Target
          </label>
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                const next = Math.max(1, desiredWorkers - 1);
                setDesiredWorkers(next);
                handleApplyWorkerCount(next);
              }}
              className="w-11 h-11 bg-zinc-900 hover:bg-zinc-800 text-white font-black text-lg rounded-xl border border-zinc-700 transition-all flex items-center justify-center active:scale-95 shadow-md"
            >
              -
            </button>
            <div className="relative flex-1">
              <input
                type="number"
                min={1}
                max={30}
                value={desiredWorkers}
                onChange={(e) => {
                  const val = Math.min(30, Math.max(1, parseInt(e.target.value, 10) || 1));
                  setDesiredWorkers(val);
                }}
                className="w-full h-11 bg-zinc-900 border-2 border-zinc-700 rounded-xl px-4 text-center text-lg font-black font-mono text-lime-400 focus:outline-none focus:border-lime-500"
              />
              <span className="absolute right-3 top-3 text-[10px] font-bold text-zinc-500">WORKERS</span>
            </div>
            <button
              onClick={() => {
                const next = Math.min(30, desiredWorkers + 1);
                setDesiredWorkers(next);
                handleApplyWorkerCount(next);
              }}
              className="w-11 h-11 bg-zinc-900 hover:bg-zinc-800 text-white font-black text-lg rounded-xl border border-zinc-700 transition-all flex items-center justify-center active:scale-95 shadow-md"
            >
              +
            </button>
          </div>
        </div>

        {/* Quick Presets */}
        <div className="lg:col-span-7 space-y-2">
          <label className="block text-xs font-bold text-zinc-400 uppercase tracking-wider">
            Available Worker Options
          </label>
          <div className="flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 30].map((preset) => (
              <button
                key={preset}
                onClick={() => {
                  setDesiredWorkers(preset);
                  handleApplyWorkerCount(preset);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold transition-all border ${
                  desiredWorkers === preset
                    ? 'bg-lime-500 text-zinc-950 border-lime-400 shadow-md shadow-lime-500/20 scale-105'
                    : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border-zinc-800 hover:border-zinc-700'
                }`}
              >
                {preset} {preset === 1 ? 'Worker' : 'Workers'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Resource Warning for 10+ workers */}
      {desiredWorkers >= 10 && (
        <div
          className={`p-4 rounded-xl border text-xs flex items-start gap-3 ${
            desiredWorkers >= 20
              ? 'bg-rose-950/30 border-rose-500/50 text-rose-300'
              : 'bg-amber-950/30 border-amber-500/50 text-amber-300'
          }`}
        >
          <AlertTriangle className={`w-5 h-5 shrink-0 mt-0.5 ${desiredWorkers >= 20 ? 'text-rose-400' : 'text-amber-400'}`} />
          <div>
            <h4 className="font-bold uppercase tracking-wider">
              {desiredWorkers >= 20 ? '🔥 HIGH HARDWARE RESOURCE WARNING (20+ WORKERS)' : '⚠️ CPU / RAM RESOURCE NOTICE (10+ WORKERS)'}
            </h4>
            <p className="mt-0.5 opacity-90">
              {desiredWorkers >= 20
                ? `Running ${desiredWorkers} concurrent Chrome browser workers consumes 6GB–12GB+ RAM and heavy CPU threads. Ensure your physical machine has sufficient hardware capacity.`
                : `Running ${desiredWorkers} concurrent browser workers will consume additional CPU and memory resources.`}
            </p>
          </div>
        </div>
      )}

      {/* Apply / Restart Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-zinc-800/80">
        <div className="text-xs text-zinc-400 flex items-center gap-2">
          <span>Active Connected: <strong className="text-white font-mono">{stats.activeWorkers}</strong></span>
          <span>•</span>
          <span>Desired Target: <strong className="text-lime-400 font-mono">{desiredWorkers}</strong></span>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleRestartWorkerPool}
            className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-bold text-xs rounded-xl border border-zinc-700 transition-all flex items-center gap-2"
          >
            <RefreshCw className="w-4 h-4 text-amber-400" /> Restart Pool
          </button>

          <button
            onClick={() => handleApplyWorkerCount()}
            disabled={isApplyingWorkers}
            className="px-6 py-2 bg-gradient-to-r from-lime-500 to-emerald-500 hover:from-lime-400 hover:to-emerald-400 text-zinc-950 font-black text-xs rounded-xl shadow-lg shadow-lime-500/20 transition-all flex items-center gap-2 disabled:opacity-50"
          >
            <Check className="w-4 h-4" />
            {isApplyingWorkers ? 'Scaling...' : `Apply Worker Count (${desiredWorkers})`}
          </button>
        </div>
      </div>
    </div>
  );

  // Lead Settings Form
  const [formMinSubs, setFormMinSubs] = useState(1000);
  const [formMaxSubs, setFormMaxSubs] = useState(1000000);
  const [formMinViews, setFormMinViews] = useState(500);
  const [formMinScore, setFormMinScore] = useState(50);
  const [formRequireEmail, setFormRequireEmail] = useState(false);
  const [formMaxDaysUpload, setFormMaxDaysUpload] = useState(90);

  // Runtime Timer calculation
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  useEffect(() => {
    if (stats.status !== 'RUNNING' || !stats.startedAt) {
      setElapsedSeconds(stats.status === 'PAUSED' ? (stats.runtimeSeconds || 0) : 0);
      return;
    }

    const startMs = new Date(stats.startedAt).getTime();
    const tick = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    tick();

    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [stats.status, stats.startedAt, stats.runtimeSeconds]);

  const formatRuntime = (sec: number) => {
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const secs = sec % 60;
    return `${hrs.toString().padStart(2, '0')}:${mins
      .toString()
      .padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // Fetch Stats & Data with high-capacity consolidated polling fallback
  const fetchData = async () => {
    try {
      // 1. Attempt consolidated single-request poll to drastically reduce Cloud Run concurrency load
      const pollRes = await safeFetchJson<{
        success: boolean;
        stats?: EngineStats;
        keywords?: DiscoveryKeyword[];
        workers?: DiscoveryWorker[];
        countryStats?: CountryLeadStat[];
        leadSettings?: LeadSettings;
        logs?: DiscoveryLog[];
      }>('/api/discovery/poll');

      let statsRes = pollRes?.stats;
      let kwRes = pollRes ? { keywords: pollRes.keywords } : null;
      let workersRes = pollRes ? { workers: pollRes.workers } : null;
      let countryRes = pollRes ? { countryStats: pollRes.countryStats } : null;
      let leadRes = pollRes ? { settings: pollRes.leadSettings } : null;
      let logsRes = pollRes ? { logs: pollRes.logs } : null;

      // 2. Fetch channels list (or full fallback if /poll is unavailable)
      let creatorsRes: any = null;
      if (pollRes) {
        creatorsRes = await safeFetchJson(
          `/api/discovery/channels?search=${encodeURIComponent(
            channelSearch
          )}&country=${encodeURIComponent(selectedCountry)}&category=${encodeURIComponent(
            selectedCategory
          )}&minScore=${minScore}&hasEmail=${hasEmailOnly}&leadOnly=${leadOnlyFilter}`
        );
      } else {
        // Fallback to legacy individual multi-request polling
        const [fStats, fKw, fWorkers, fCreators, fCountry, fLead, fLogs] = await Promise.all([
          safeFetchJson('/api/discovery/stats'),
          safeFetchJson('/api/discovery/keywords'),
          safeFetchJson('/api/discovery/workers'),
          safeFetchJson(
            `/api/discovery/channels?search=${encodeURIComponent(
              channelSearch
            )}&country=${encodeURIComponent(selectedCountry)}&category=${encodeURIComponent(
              selectedCategory
            )}&minScore=${minScore}&hasEmail=${hasEmailOnly}&leadOnly=${leadOnlyFilter}`
          ),
          safeFetchJson('/api/discovery/country-stats'),
          safeFetchJson('/api/discovery/lead-settings'),
          safeFetchJson('/api/discovery/logs'),
        ]);
        statsRes = fStats;
        kwRes = fKw;
        workersRes = fWorkers;
        creatorsRes = fCreators;
        countryRes = fCountry;
        leadRes = fLead;
        logsRes = fLogs;
      }

      if (!statsRes && !creatorsRes) {
        setApiConnectionError('Connecting to discovery server... Stored SQLite & checkpoint records remain safely preserved on disk.');
        return;
      }

      setApiConnectionError(null);
      setIsInitialLoading(false);

      if (statsRes) setStats(statsRes);
      if (kwRes?.keywords) setKeywords(kwRes.keywords);
      if (workersRes?.workers) setWorkers(workersRes.workers);
      if (creatorsRes?.creators && Array.isArray(creatorsRes.creators)) {
        setCreators(creatorsRes.creators);
      }
      if (countryRes?.countryStats) setCountryStats(countryRes.countryStats);
      if (leadRes?.settings) {
        setLeadSettings(leadRes.settings);
        setFormMinSubs(leadRes.settings.minSubscribers);
        setFormMaxSubs(leadRes.settings.maxSubscribers);
        setFormMinViews(leadRes.settings.minAvgViews);
        setFormMinScore(leadRes.settings.minOpportunityScore);
        setFormRequireEmail(leadRes.settings.requireEmail);
        setFormMaxDaysUpload(leadRes.settings.maxDaysSinceLastUpload);
      }
      if (logsRes && !isFeedPaused) setLogs(logsRes.logs || []);

      try {
        const recRes = await safeFetchJson<any>('/api/discovery/recovery/status');
        if (recRes?.success) {
          setRecoveryStatus(recRes);
        }
      } catch (_) {}
    } catch (err: any) {
      console.error('Error fetching discovery engine data:', err);
      setApiConnectionError(`Connection issue detected during refresh (${err?.message || 'server unreachable'}). Stored data is safe.`);
    }
  };

  const [startErrorBanner, setStartErrorBanner] = useState<string | null>(null);
  const [apiConnectionError, setApiConnectionError] = useState<string | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(true);

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 3000);
    return () => clearInterval(interval);
  }, [channelSearch, selectedCountry, selectedCategory, minScore, hasEmailOnly, leadOnlyFilter, isFeedPaused]);

  const handleStartEngine = async () => {
    setStartErrorBanner(null);
    const connectedCount = stats.connectedWorkers ?? stats.activeWorkers;
    if (connectedCount === 0) {
      setStartErrorBanner("Cannot start discovery — no local workers connected. Please launch 'node local_agent.js' on your computer.");
      return;
    }
    if (stats.queuedKeywords === 0) {
      setStartErrorBanner("Cannot start discovery — no pending keywords in queue. Please add keywords first.");
      return;
    }
    try {
      const res = await safeFetchJson<{ success: boolean; error?: string }>('/api/discovery/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'RUNNING' }),
      });

      if (res && !res.success && res.error) {
        setStartErrorBanner(res.error);
      } else {
        await fetchData();
      }
    } catch (err) {
      setStartErrorBanner("Failed to communicate with discovery server.");
    }
  };

  // Engine control action
  const handleControlAction = async (
    action?: 'RUNNING' | 'PAUSED' | 'STOPPED' | 'IDLE',
    browserMode?: 'live' | 'headless',
    maxWorkers?: number
  ) => {
    setStartErrorBanner(null);
    if (action === 'RUNNING') {
      return handleStartEngine();
    }
    try {
      const res = await safeFetchJson<{ success: boolean; error?: string }>('/api/discovery/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, browserMode, maxWorkers }),
      });

      if (res && !res.success && res.error) {
        setStartErrorBanner(res.error);
      }
      fetchData();
    } catch (e) {
      console.error(e);
    }
  };

  const handleAddKeyword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeywordInput.trim()) return;

    try {
      await fetch('/api/discovery/keywords/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          keyword: newKeywordInput.trim(),
          niche: newKeywordNiche,
          region: newKeywordRegion,
        }),
      });
      setNewKeywordInput('');
      fetchData();
    } catch (e) {
      console.error(e);
    }
  };

  const handleBulkAddKeywords = async () => {
    const list = bulkText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length === 0) return;

    try {
      await fetch('/api/discovery/keywords/bulk-add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ textList: list, niche: newKeywordNiche }),
      });
      setBulkText('');
      setBulkKeywordModal(false);
      fetchData();
    } catch (e) {
      console.error(e);
    }
  };

  const handleExpandWorldwide = async () => {
    setIsExpanding(true);
    try {
      await fetch('/api/discovery/keywords/expand-worldwide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ niche: newKeywordNiche }),
      });
      await fetchData();
    } catch (e) {
      console.error(e);
    } finally {
      setIsExpanding(false);
    }
  };

  const handleKeywordAction = async (action: 'delete' | 'retry' | 'pause' | 'clear_all', id?: string) => {
    try {
      await fetch('/api/discovery/keywords/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, id }),
      });
      fetchData();
    } catch (e) {
      console.error(e);
    }
  };

  const handleRunCloudCycle = async () => {
    setCloudCycleRunning(true);
    try {
      await fetch('/api/discovery/run-cloud-cycle', { method: 'POST' });
      await fetchData();
    } catch (e) {
      console.error(e);
    } finally {
      setCloudCycleRunning(false);
    }
  };

  const handleSaveLeadSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingLeadSettings(true);
    try {
      await fetch('/api/discovery/lead-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          minSubscribers: formMinSubs,
          maxSubscribers: formMaxSubs,
          minAvgViews: formMinViews,
          minOpportunityScore: formMinScore,
          requireEmail: formRequireEmail,
          maxDaysSinceLastUpload: formMaxDaysUpload,
        }),
      });
      await fetchData();
    } catch (e) {
      console.error(e);
    } finally {
      setSavingLeadSettings(false);
    }
  };

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Complete Dataset Export States
  const [exportProgress, setExportProgress] = useState<{
    isExporting: boolean;
    loaded: number;
    total: number;
    stage: string;
    error?: string | null;
    success?: string | null;
    createdSheetUrl?: string | null;
    createdSheetTitle?: string | null;
  } | null>(null);

  const handleExportCompleteCSV = async (leadOnly = false) => {
    try {
      setExportProgress({
        isExporting: true,
        loaded: 0,
        total: 0,
        stage: 'Connecting to database...',
        error: null,
      });

      const allCreators = await fetchAllStoredCreators({
        leadOnly,
        onProgress: (p) => {
          setExportProgress({
            isExporting: true,
            loaded: p.loaded,
            total: p.total,
            stage: p.stage,
          });
        },
      });

      if (allCreators.length === 0) {
        setExportProgress({
          isExporting: false,
          loaded: 0,
          total: 0,
          stage: 'No creators found.',
          error: 'No creators found in the persistent database.',
        });
        return;
      }

      setExportProgress((prev) =>
        prev
          ? {
              ...prev,
              stage: `Generating CSV for ${allCreators.length.toLocaleString()} creators...`,
            }
          : null
      );
      const csv = generateCompleteCreatorsCsv(allCreators);
      const filename = leadOnly
        ? `qualified_leads_export_${allCreators.length}_creators_${Date.now()}.csv`
        : `complete_worldwide_youtube_creators_${allCreators.length}_creators_${Date.now()}.csv`;

      triggerCsvDownload(csv, filename);

      setExportProgress({
        isExporting: false,
        loaded: allCreators.length,
        total: allCreators.length,
        stage: `Successfully exported ${allCreators.length.toLocaleString()} / ${allCreators.length.toLocaleString()} creators!`,
        success: `Downloaded complete CSV with all ${allCreators.length.toLocaleString()} unique creators and full fields.`,
      });
    } catch (err: any) {
      setExportProgress({
        isExporting: false,
        loaded: 0,
        total: 0,
        stage: 'Export failed',
        error: err?.message || 'Failed to export creators',
      });
    }
  };

  const handleExportCompleteJSON = async (leadOnly = false) => {
    try {
      setExportProgress({
        isExporting: true,
        loaded: 0,
        total: 0,
        stage: 'Connecting to database...',
        error: null,
      });

      const allCreators = await fetchAllStoredCreators({
        leadOnly,
        onProgress: (p) => {
          setExportProgress({
            isExporting: true,
            loaded: p.loaded,
            total: p.total,
            stage: p.stage,
          });
        },
      });

      if (allCreators.length === 0) {
        setExportProgress({
          isExporting: false,
          loaded: 0,
          total: 0,
          stage: 'No creators found.',
          error: 'No creators found in the persistent database.',
        });
        return;
      }

      const filename = leadOnly
        ? `qualified_leads_${allCreators.length}_creators_${Date.now()}.json`
        : `complete_youtube_creators_${allCreators.length}_creators_${Date.now()}.json`;

      triggerJsonDownload(allCreators, filename);

      setExportProgress({
        isExporting: false,
        loaded: allCreators.length,
        total: allCreators.length,
        stage: `Successfully exported ${allCreators.length.toLocaleString()} / ${allCreators.length.toLocaleString()} creators!`,
        success: `Downloaded complete JSON dataset containing all ${allCreators.length.toLocaleString()} unique creators.`,
      });
    } catch (err: any) {
      setExportProgress({
        isExporting: false,
        loaded: 0,
        total: 0,
        stage: 'Export failed',
        error: err?.message || 'Failed to export JSON',
      });
    }
  };

  const handleExportToGoogleSheets = async (leadOnly = false) => {
    try {
      setExportProgress({
        isExporting: true,
        loaded: 0,
        total: 0,
        stage: 'Authenticating with Google...',
        error: null,
      });

      let token = await getAccessToken();
      if (!token) {
        const signRes = await googleSignIn();
        if (signRes) {
          token = signRes.accessToken;
        }
      }

      if (!token) {
        throw new Error('Please sign in with Google to create spreadsheets directly in your Google Drive.');
      }

      setExportProgress({
        isExporting: true,
        loaded: 0,
        total: 0,
        stage: 'Fetching complete dataset from database...',
      });

      const allCreators = await fetchAllStoredCreators({
        leadOnly,
        onProgress: (p) => {
          setExportProgress({
            isExporting: true,
            loaded: p.loaded,
            total: p.total,
            stage: p.stage,
          });
        },
      });

      if (allCreators.length === 0) {
        throw new Error('No creators found to export.');
      }

      const title = leadOnly
        ? `YouTube Qualified Leads - ${allCreators.length} Creators - ${new Date().toISOString().split('T')[0]}`
        : `YouTube Complete Creators Database - ${allCreators.length} Channels - ${new Date().toISOString().split('T')[0]}`;

      const res = await exportCreatorsToGoogleSheet(token, allCreators, title, (stage) => {
        setExportProgress((prev) => (prev ? { ...prev, stage } : null));
      });

      setExportProgress({
        isExporting: false,
        loaded: allCreators.length,
        total: allCreators.length,
        stage: `Exported ${allCreators.length.toLocaleString()} / ${allCreators.length.toLocaleString()} creators to Google Sheets!`,
        createdSheetUrl: res.spreadsheetUrl,
        createdSheetTitle: res.title,
        success: `Successfully created Google Sheet with ${allCreators.length.toLocaleString()} creators.`,
      });
    } catch (err: any) {
      setExportProgress({
        isExporting: false,
        loaded: 0,
        total: 0,
        stage: 'Google Sheets export failed',
        error: err?.message || 'Failed to export to Google Sheets',
      });
    }
  };

  const handleCopyGoogleSheetsTSV = async (leadOnly = false) => {
    try {
      setExportProgress({
        isExporting: true,
        loaded: 0,
        total: 0,
        stage: 'Fetching complete dataset for clipboard...',
      });

      const allCreators = await fetchAllStoredCreators({
        leadOnly,
        onProgress: (p) => {
          setExportProgress({
            isExporting: true,
            loaded: p.loaded,
            total: p.total,
            stage: p.stage,
          });
        },
      });

      if (allCreators.length === 0) {
        throw new Error('No creators found to copy.');
      }

      const tsv = generateCompleteCreatorsTsv(allCreators);
      await navigator.clipboard.writeText(tsv);

      setExportProgress({
        isExporting: false,
        loaded: allCreators.length,
        total: allCreators.length,
        stage: `Copied ${allCreators.length.toLocaleString()} / ${allCreators.length.toLocaleString()} creators to clipboard!`,
        success: `Copied ${allCreators.length.toLocaleString()} creators formatted for instant Google Sheets pasting (Ctrl+V).`,
      });
    } catch (err: any) {
      setExportProgress({
        isExporting: false,
        loaded: 0,
        total: 0,
        stage: 'Copy failed',
        error: err?.message || 'Failed to copy to clipboard',
      });
    }
  };

  // Backwards compatible aliases
  const downloadCSV = () => handleExportCompleteCSV(false);
  const downloadJSON = () => handleExportCompleteJSON(false);

  // Calculations for progress & queues
  const totalKeywordsCount = keywords.length > 0 ? keywords.length : (stats.queuedKeywords + stats.completedKeywords + stats.activeSearches);
  const completedKwCount = stats.completedKeywords;
  const runningKwCount = stats.activeSearches;
  const pendingKwCount = stats.queuedKeywords;
  const progressPct = totalKeywordsCount > 0 ? Math.min(100, Math.round((completedKwCount / totalKeywordsCount) * 100)) : 0;

  // Filtered keywords
  const filteredKeywords = keywords.filter((k) => {
    if (keywordFilterTab === 'all') return true;
    return k.status === keywordFilterTab;
  });

  // Filtered activity logs
  const filteredLogs = logs.filter((l) => {
    if (logFilterWorker !== 'All' && l.workerId !== logFilterWorker) return false;
    if (logFilterLevel !== 'All' && l.level !== logFilterLevel) return false;
    return true;
  });

  // Qualified Leads
  const qualifiedLeadsList = creators.filter((c) => c.isLead);

  // Sorted opportunity creators
  const opportunityCreators = [...creators]
    .filter((c) => c.opportunityScore >= 60)
    .sort((a, b) => {
      if (opportunitySort === 'views') return b.averageViews - a.averageViews;
      if (opportunitySort === 'subs') return b.subscriberCount - a.subscriberCount;
      if (opportunitySort === 'recent') return new Date(b.lastCheckedAt).getTime() - new Date(a.lastCheckedAt).getTime();
      return b.opportunityScore - a.opportunityScore;
    });

  const serverOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const runAgentCommand = `node local_agent.js --server=${serverOrigin} --workers=8 --mode=live`;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 font-sans flex flex-col antialiased selection:bg-lime-500 selection:text-black">
      {/* Top Control Center Header */}
      <header className="bg-zinc-900/90 border-b border-zinc-800 backdrop-blur-md sticky top-0 z-40 px-4 py-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Main Title & Live Status */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              className="p-2 hover:bg-zinc-800 rounded-lg text-zinc-400 hover:text-white transition-colors"
              title="Toggle Sidebar"
            >
              {sidebarCollapsed ? <ChevronRight className="w-5 h-5" /> : <ChevronLeft className="w-5 h-5" />}
            </button>

            <div className="p-2.5 bg-lime-500/10 border border-lime-500/20 rounded-xl">
              <Globe className="w-6 h-6 text-lime-400 animate-pulse" />
            </div>

            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-black tracking-tight text-white flex items-center gap-2">
                  WORLDWIDE YOUTUBE CREATOR DISCOVERY ENGINE
                </h1>
                
                {/* Dynamic State Badge */}
                <span
                  className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-black tracking-wider uppercase border ${
                    stats.status === 'RUNNING' && stats.activeWorkers > 0
                      ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40 shadow-sm shadow-emerald-500/20'
                      : stats.status === 'RUNNING' && stats.activeWorkers === 0
                      ? 'bg-amber-500/20 text-amber-400 border-amber-500/40 animate-pulse'
                      : stats.status === 'PAUSED'
                      ? 'bg-orange-500/20 text-orange-400 border-orange-500/40'
                      : stats.status === 'STOPPED'
                      ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                      : 'bg-zinc-800 text-zinc-300 border-zinc-700'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full mr-2 ${
                      stats.status === 'RUNNING' && stats.activeWorkers > 0
                        ? 'bg-emerald-400 animate-ping'
                        : stats.status === 'RUNNING' && stats.activeWorkers === 0
                        ? 'bg-amber-400 animate-pulse'
                        : stats.status === 'PAUSED'
                        ? 'bg-orange-400'
                        : stats.status === 'STOPPED'
                        ? 'bg-rose-400'
                        : 'bg-zinc-400'
                    }`}
                  ></span>
                  {stats.status === 'RUNNING' && stats.activeWorkers > 0
                    ? `🟢 ENGINE RUNNING (${stats.activeWorkers} ACTIVE)`
                    : stats.status === 'RUNNING' && stats.activeWorkers === 0
                    ? '⚠️ RUNNING — WAITING FOR WORKER'
                    : stats.status === 'PAUSED'
                    ? '⏸ ENGINE PAUSED'
                    : stats.status === 'STOPPED'
                    ? '🛑 ENGINE STOPPED'
                    : '⚪ SYSTEM IDLE'}
                </span>
              </div>

              <div className="flex items-center gap-4 text-xs text-zinc-400 mt-1 font-mono">
                <span>
                  Started:{' '}
                  {stats.status === 'RUNNING' || (stats.status === 'PAUSED' && stats.startedAt)
                    ? new Date(stats.startedAt!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : '--'}
                </span>
                <span>•</span>
                <span>
                  Runtime:{' '}
                  {stats.status === 'RUNNING' || stats.status === 'PAUSED'
                    ? formatRuntime(elapsedSeconds)
                    : '00:00:00'}
                </span>
                <span>•</span>
                <span className="text-zinc-300">
                  Desired: <strong className="text-lime-400">{stats.desiredWorkers || stats.maxWorkers}</strong> | Connected: <strong className="text-amber-400">{stats.connectedWorkers ?? stats.activeWorkers}</strong> | Active: <strong className="text-emerald-400">{stats.activeWorkers}</strong>
                </span>
                <span>•</span>
                <span className="text-cyan-400 uppercase">Mode: {stats.browserMode}</span>
              </div>
            </div>
          </div>

          {/* Scraper Global Control Panel */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Start / Pause / Stop Buttons */}
            <div className="flex items-center bg-zinc-950 p-1 rounded-xl border border-zinc-800">
              <button
                onClick={handleStartEngine}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  stats.status === 'RUNNING'
                    ? 'bg-emerald-500 text-zinc-950 shadow-md shadow-emerald-500/20'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
                }`}
              >
                <Play className="w-3.5 h-3.5 fill-current" /> START
              </button>
              <button
                onClick={() => handleControlAction('PAUSED')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  stats.status === 'PAUSED'
                    ? 'bg-amber-500 text-zinc-950 shadow-md shadow-amber-500/20'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
                }`}
              >
                <Pause className="w-3.5 h-3.5 fill-current" /> PAUSE
              </button>
              <button
                onClick={() => handleControlAction('STOPPED')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  stats.status === 'STOPPED'
                    ? 'bg-rose-500 text-white shadow-md shadow-rose-500/20'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
                }`}
              >
                <Square className="w-3.5 h-3.5 fill-current" /> STOP
              </button>
            </div>

            {/* Live Chrome vs Headless */}
            <div className="flex items-center bg-zinc-950 p-1 rounded-xl border border-zinc-800 text-xs">
              <button
                onClick={() => handleControlAction(undefined, 'live')}
                className={`px-3 py-1.5 rounded-lg font-bold transition-all ${
                  stats.browserMode === 'live'
                    ? 'bg-lime-500 text-zinc-950 shadow-md shadow-lime-500/20'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                ● Live Chrome
              </button>
              <button
                onClick={() => handleControlAction(undefined, 'headless')}
                className={`px-3 py-1.5 rounded-lg font-bold transition-all ${
                  stats.browserMode === 'headless'
                    ? 'bg-zinc-800 text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                ○ Headless
              </button>
            </div>

            {/* Test 1 Worker Mode Button */}
            <button
              onClick={() => setShowTestModal(true)}
              className="flex items-center gap-1.5 px-3 py-2 bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 font-bold text-xs rounded-xl border border-amber-500/30 transition-all"
            >
              <Terminal className="w-3.5 h-3.5" /> Test 1 Worker
            </button>

            {/* Clear Demo Data Button */}
            <button
              onClick={handleClearDemoData}
              disabled={isPurgingData}
              className="flex items-center gap-1.5 px-3 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 font-bold text-xs rounded-xl border border-rose-500/30 transition-all disabled:opacity-50"
            >
              <XCircle className="w-3.5 h-3.5" /> {isPurgingData ? 'Purging...' : 'Clear Demo Data'}
            </button>

            {/* Run Cloud Cycle */}
            <button
              onClick={handleRunCloudCycle}
              disabled={cloudCycleRunning}
              className="flex items-center gap-2 px-3.5 py-2 bg-gradient-to-r from-lime-500 to-emerald-500 hover:from-lime-400 hover:to-emerald-400 text-zinc-950 font-black text-xs rounded-xl shadow-lg shadow-lime-500/20 transition-all disabled:opacity-50"
            >
              <Zap className={`w-4 h-4 ${cloudCycleRunning ? 'animate-spin' : ''}`} />
              {cloudCycleRunning ? 'Executing Cycle...' : 'Run Discovery Cycle'}
            </button>
          </div>
        </div>

        {/* TEST 1 WORKER SCRAPE SUITE MODAL */}
        <TestScrapeModal
          isOpen={showTestModal}
          onClose={() => setShowTestModal(false)}
          onTestCompleted={() => fetchData()}
        />

        {/* ERROR / WARNING BANNER FOR START ATTEMPTS */}
        {startErrorBanner && (
          <div className="mt-3 bg-rose-500/10 border-2 border-rose-500/40 rounded-xl p-3.5 flex items-center justify-between gap-3 text-xs text-rose-300 shadow-lg animate-shake">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
              <span className="font-semibold">{startErrorBanner}</span>
            </div>
            <button
              onClick={() => setStartErrorBanner(null)}
              className="px-2.5 py-1 bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 rounded-lg text-[11px] font-bold transition-all"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* DATABASE PROTECTION & API CONNECTION ERROR BANNER */}
        {apiConnectionError && (
          <div className="mt-3 bg-amber-950/40 border border-amber-500/40 text-amber-200 px-4 py-3 rounded-xl flex items-center justify-between gap-3 shadow-lg">
            <div className="flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 animate-pulse" />
              <div>
                <span className="font-bold text-xs uppercase tracking-wider text-amber-300 block">
                  Persistent Database Safe & Protected
                </span>
                <span className="text-xs text-amber-200/90">{apiConnectionError}</span>
              </div>
            </div>
            <button
              onClick={() => fetchData()}
              className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs rounded-lg transition-all shrink-0"
            >
              Retry Sync
            </button>
          </div>
        )}

        {/* PROMINENT ALERT BANNER WHEN ZERO WORKERS CONNECTED */}
        {stats.activeWorkers === 0 && stats.status === 'RUNNING' && (
          <div className="mt-3 bg-amber-500/10 border-2 border-amber-500/40 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
            <div className="flex items-start gap-3">
              <div className="p-2 bg-amber-500/20 rounded-lg text-amber-400 shrink-0 mt-0.5">
                <AlertTriangle className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <h4 className="text-xs font-black uppercase text-amber-400 tracking-wider flex items-center gap-2">
                  NO LOCAL BROWSER WORKERS CONNECTED — PROGRESS WAITING
                </h4>
                <p className="text-xs text-zinc-300 mt-0.5">
                  The discovery engine has <strong className="text-white font-mono">{stats.queuedKeywords} pending search keywords</strong> in queue, but 0 local browser workers are currently connected to execute the scraping jobs.
                </p>
              </div>
            </div>
            <button
              onClick={() => setActiveTab('local_setup')}
              className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-black text-xs rounded-lg transition-all shrink-0 flex items-center gap-2 shadow-md shadow-amber-500/20"
            >
              <Terminal className="w-4 h-4" /> Setup Local Worker Now
            </button>
          </div>
        )}

        {/* INTERRUPTED DISCOVERY BANNER (CRASH / UNEXPECTED SHUTDOWN DETECTION) */}
        {recoveryStatus?.hasInterruptedRun && recoveryStatus?.interruptedRun && stats.status !== 'RUNNING' && (
          <div className="mt-3 bg-amber-500/15 border-2 border-amber-500/60 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl animate-in fade-in">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-amber-500/25 rounded-xl text-amber-400 shrink-0 mt-0.5">
                <AlertTriangle className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <h4 className="text-sm font-black uppercase text-amber-400 tracking-wider flex items-center gap-2">
                  Interrupted Discovery Found
                </h4>
                <p className="text-xs text-zinc-300 mt-1">
                  Discovery run <span className="font-mono text-white font-bold">{recoveryStatus.interruptedRun.runId}</span> was interrupted by an unexpected shutdown ({recoveryStatus.stats?.completedKeywords || 0} keywords completed, {recoveryStatus.stats?.pendingKeywords || 0} pending). All discovered leads remain safely preserved on disk.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                onClick={handleRestoreInterruptedDiscovery}
                disabled={isRestoringRun}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-black text-xs rounded-xl transition-all flex items-center gap-2 shadow-md shadow-amber-500/20 disabled:opacity-50"
              >
                {isRestoringRun ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
                Restore Interrupted Discovery
              </button>
              <button
                onClick={handleStartNewDiscovery}
                disabled={isRestoringRun}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs rounded-xl border border-zinc-700 transition-all flex items-center gap-2 disabled:opacity-50"
              >
                <Plus className="w-4 h-4" /> Start New Discovery
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Container Layout */}
      <div className="flex-1 flex overflow-hidden">
        {/* Navigation Sidebar */}
        <aside
          className={`${
            sidebarCollapsed ? 'w-16' : 'w-64'
          } bg-zinc-900 border-r border-zinc-800 transition-all duration-300 shrink-0 flex flex-col justify-between`}
        >
          <div className="p-3 space-y-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 px-3 pt-2">
              {!sidebarCollapsed && 'Scraper Control Panel'}
            </div>

            <nav className="space-y-1">
              <button
                onClick={() => setActiveTab('overview')}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === 'overview'
                    ? 'bg-lime-500/15 text-lime-400 border border-lime-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
                }`}
              >
                <LayoutDashboard className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>Overview & Progress</span>}
              </button>

              <button
                onClick={() => setActiveTab('gemini_copilot')}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === 'gemini_copilot'
                    ? 'bg-blue-600/25 text-blue-300 border border-blue-500/50 shadow-md shadow-blue-500/20'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Sparkles className="w-4 h-4 text-cyan-400 shrink-0 animate-pulse" />
                  {!sidebarCollapsed && <span>Gemini Copilot</span>}
                </div>
                {!sidebarCollapsed && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-blue-500/20 text-cyan-300 border border-cyan-500/30">
                    GEMINI
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('graph')}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === 'graph'
                    ? 'bg-lime-500/15 text-lime-400 border border-lime-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <GitFork className="w-4 h-4 text-[#D1FF00] shrink-0" />
                  {!sidebarCollapsed && <span>Discovery Graph</span>}
                </div>
                {!sidebarCollapsed && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-black bg-[#D1FF00]/20 text-[#D1FF00]">
                    DAG
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('audit')}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === 'audit'
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 shadow-sm'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  {!sidebarCollapsed && <span>Data Audit & Integrity</span>}
                </div>
                {!sidebarCollapsed && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                    REAL DATA
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('local_setup')}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === 'local_setup'
                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40 shadow-md shadow-amber-500/10'
                    : 'text-zinc-300 hover:text-white hover:bg-zinc-800/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Terminal className="w-4 h-4 text-amber-400 shrink-0" />
                  {!sidebarCollapsed && <span>Local Worker Setup</span>}
                </div>
                {!sidebarCollapsed && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-black ${
                      stats.activeWorkers > 0 ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'
                    }`}
                  >
                    {stats.activeWorkers} Connected
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('leads')}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === 'leads'
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Flame className="w-4 h-4 text-emerald-400 shrink-0" />
                  {!sidebarCollapsed && <span>Qualified Leads</span>}
                </div>
                {!sidebarCollapsed && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-black font-mono">
                    {stats.qualifiedLeads}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('channels')}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === 'channels'
                    ? 'bg-lime-500/15 text-lime-400 border border-lime-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Globe className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span>Creators DB</span>}
                </div>
                {!sidebarCollapsed && (
                  <span className="px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 text-[10px] font-mono">
                    {stats.channelsDiscovered}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('keywords')}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === 'keywords'
                    ? 'bg-lime-500/15 text-lime-400 border border-lime-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Search className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span>Keywords Queue</span>}
                </div>
                {!sidebarCollapsed && (
                  <span className="px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 text-[10px] font-mono">
                    {completedKwCount}/{totalKeywordsCount}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('workers')}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === 'workers'
                    ? 'bg-lime-500/15 text-lime-400 border border-lime-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Cpu className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span>Browser Swarm</span>}
                </div>
                {!sidebarCollapsed && (
                  <span className="px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 text-[10px] font-mono">
                    {stats.activeWorkers}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab('activity')}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === 'activity'
                    ? 'bg-lime-500/15 text-lime-400 border border-lime-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
                }`}
              >
                <ActivityIcon className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>Live Log Feed</span>}
              </button>

              <button
                onClick={() => setActiveTab('settings')}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-bold text-xs transition-all ${
                  activeTab === 'settings'
                    ? 'bg-lime-500/15 text-lime-400 border border-lime-500/30'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800/60'
                }`}
              >
                <SettingsIcon className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>Lead Criteria & Export</span>}
              </button>
            </nav>
          </div>

          {!sidebarCollapsed && (
            <div className="p-3 border-t border-zinc-800 bg-zinc-950/50 space-y-2 text-xs">
              <div className="flex items-center justify-between text-zinc-400 text-[11px]">
                <span>Mandate Rules:</span>
                <span className="text-emerald-400 font-bold">STRICT</span>
              </div>
              <div className="text-[10px] text-zinc-500 space-y-1">
                <p>🚫 Excluded: India & Bangladesh</p>
                <p>✅ Retained: Unknown Locations</p>
              </div>
            </div>
          )}
        </aside>

        {/* Content View Area */}
        <main className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6 bg-zinc-950">
          {/* TAB GRAPH: RECOMMENDATION DISCOVERY DAG */}
          {activeTab === 'graph' && (
            <RecommendationGraphView
              mode={stats.mode || 'RECOMMENDATION_GRAPH'}
              engineStatus={stats.status}
              onSetMode={handleSetMode}
              onControlAction={(act) => handleControlAction(act === 'START' ? 'RUNNING' : act)}
            />
          )}

          {/* TAB 1: OVERVIEW & PROGRESS */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              {/* Top Dashboard Stat Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {/* QUEUE PROGRESS */}
                  <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center justify-between text-zinc-400 text-xs">
                      <span className="font-bold uppercase tracking-wider">Search Queue</span>
                      <Search className="w-4 h-4 text-lime-400" />
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-2xl font-black text-white font-mono">
                        {completedKwCount} <span className="text-xs text-zinc-500 font-normal">/ {totalKeywordsCount}</span>
                      </span>
                      <span className="text-sm font-black text-lime-400 font-mono">{progressPct}%</span>
                    </div>
                    <div className="w-full bg-zinc-800 h-2 rounded-full overflow-hidden">
                      <div
                        className="bg-gradient-to-r from-lime-500 to-emerald-400 h-full transition-all duration-500"
                        style={{ width: `${progressPct}%` }}
                      ></div>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-zinc-400 pt-1">
                      <span>Pending: {pendingKwCount}</span>
                      <span>Running: {runningKwCount}</span>
                    </div>
                  </div>

                  {/* WORKERS METRIC CARD */}
                  <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center justify-between text-zinc-400 text-xs">
                      <span className="font-bold uppercase tracking-wider">Browser Workers</span>
                      <Cpu className={stats.connectedWorkers > 0 ? 'w-4 h-4 text-emerald-400 animate-pulse' : 'w-4 h-4 text-amber-400'} />
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center pt-1">
                      <div className="bg-zinc-950 p-2 rounded-xl border border-zinc-800">
                        <div className="text-[10px] text-zinc-500 uppercase font-bold">Desired</div>
                        <div className="text-lg font-black text-lime-400 font-mono">{stats.desiredWorkers || stats.maxWorkers}</div>
                      </div>
                      <div className="bg-zinc-950 p-2 rounded-xl border border-zinc-800">
                        <div className="text-[10px] text-zinc-500 uppercase font-bold">Connected</div>
                        <div className="text-lg font-black text-amber-400 font-mono">{stats.connectedWorkers ?? stats.activeWorkers}</div>
                      </div>
                      <div className="bg-zinc-950 p-2 rounded-xl border border-zinc-800">
                        <div className="text-[10px] text-zinc-500 uppercase font-bold">Active</div>
                        <div className="text-lg font-black text-emerald-400 font-mono">{stats.activeWorkers}</div>
                      </div>
                    </div>
                    <div className="text-xs text-zinc-400 flex items-center justify-between pt-1 border-t border-zinc-800">
                      <span>Mode: <strong className="text-lime-400 uppercase">{stats.browserMode}</strong></span>
                      <button onClick={() => setActiveTab('local_setup')} className="text-lime-400 hover:underline font-bold text-[11px]">
                        Worker Setup →
                      </button>
                    </div>
                  </div>

                  {/* DISCOVERED CREATORS */}
                  <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center justify-between text-zinc-400 text-xs">
                      <span className="font-bold uppercase tracking-wider">Discovered Creators</span>
                      <Globe className="w-4 h-4 text-cyan-400" />
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-2xl font-black text-white font-mono">
                        {stats.channelsDiscovered.toLocaleString()}
                      </span>
                      <span className="text-xs text-zinc-400">Deduplicated</span>
                    </div>
                    <div className="text-xs text-zinc-400 flex items-center justify-between pt-1 border-t border-zinc-800">
                      <span>Processed Videos: <strong className="text-white font-mono">{stats.videosProcessed.toLocaleString()}</strong></span>
                    </div>
                  </div>

                  {/* QUALIFIED LEADS */}
                  <div className="bg-zinc-900 border border-emerald-500/30 bg-emerald-950/10 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center justify-between text-zinc-400 text-xs">
                      <span className="font-bold uppercase tracking-wider text-emerald-400">Qualified Leads</span>
                      <Flame className="w-4 h-4 text-emerald-400 animate-pulse" />
                    </div>
                    <div className="flex items-baseline justify-between">
                      <span className="text-2xl font-black text-emerald-400 font-mono">
                        {stats.qualifiedLeads.toLocaleString()}
                      </span>
                      <span className="text-xs font-bold text-emerald-400 bg-emerald-500/20 px-2 py-0.5 rounded-full">
                        {stats.channelsDiscovered > 0
                          ? `${Math.round((stats.qualifiedLeads / stats.channelsDiscovered) * 100)}% Conversion`
                          : '0%'}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-400 flex items-center justify-between pt-1 border-t border-zinc-800">
                      <span>Criteria: <strong className="text-zinc-200">{leadSettings.minSubscribers.toLocaleString()}+ Subs</strong></span>
                      <button onClick={() => setActiveTab('leads')} className="text-emerald-400 hover:underline font-bold">
                        View Leads
                      </button>
                    </div>
                  </div>
                </div>

                {/* SECONDARY ROW: LOCATION EXCLUSION AUDIT CARD & COUNTRY LEADERBOARD */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  {/* REAL-TIME QUALIFIED LEADS BY COUNTRY LEADERBOARD */}
                  <div className="lg:col-span-2 bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-5">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                          <Globe className="w-4 h-4 text-lime-400" /> QUALIFIED LEADS BY COUNTRY LEADERBOARD
                        </h2>
                        <p className="text-xs text-zinc-400 mt-1">
                          Real-time country distribution calculated directly from verified qualified creator leads
                        </p>
                      </div>
                      <span className="px-2.5 py-1 bg-lime-500/10 text-lime-400 border border-lime-500/30 rounded-full text-xs font-bold font-mono">
                        {countryStats.length} Countries Discovered
                      </span>
                    </div>

                    {countryStats.length === 0 ? (
                      <div className="p-8 text-center text-zinc-500 bg-zinc-950 rounded-xl border border-zinc-800 space-y-2">
                        <Globe className="w-8 h-8 text-zinc-600 mx-auto" />
                        <p className="text-xs">No country statistics available yet. Run a discovery cycle or connect local browser workers to populate lead counts.</p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {countryStats.map((item) => (
                          <div
                            key={item.country}
                            onClick={() => {
                              setSelectedCountry(item.country);
                              setActiveTab('channels');
                            }}
                            className="group bg-zinc-950 p-3.5 rounded-xl border border-zinc-800/80 hover:border-lime-500/50 transition-all cursor-pointer space-y-2"
                          >
                            <div className="flex items-center justify-between text-xs">
                              <div className="flex items-center gap-2.5 font-bold text-white group-hover:text-lime-400 transition-colors">
                                <span className="text-base">{item.flag}</span>
                                <span>{item.country}</span>
                              </div>
                              <div className="flex items-center gap-3 font-mono">
                                <span className="text-zinc-400">Avg Score: <strong className="text-emerald-400">{item.avgScore}/100</strong></span>
                                <span className="text-white font-bold">{item.count.toLocaleString()} Leads</span>
                                <span className="text-lime-400 font-bold w-12 text-right">{item.pct}%</span>
                              </div>
                            </div>
                            <div className="w-full bg-zinc-900 h-2 rounded-full overflow-hidden">
                              <div
                                className="bg-lime-500 h-full rounded-full transition-all duration-500"
                                style={{ width: `${Math.max(2, item.pct)}%` }}
                              ></div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* LOCATION EXCLUSION AUDIT CARD */}
                  <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-5 flex flex-col justify-between">
                    <div className="space-y-4">
                      <h2 className="text-sm font-black uppercase tracking-wider text-rose-400 flex items-center gap-2">
                        <ShieldAlert className="w-4 h-4 text-rose-400" /> LOCATION EXCLUSIONS AUDIT
                      </h2>
                      <p className="text-xs text-zinc-400">
                        Strict exclusion enforcement guarantees India & Bangladesh creators are filtered out during ingestion.
                      </p>

                      <div className="space-y-3">
                        <div className="p-3 bg-zinc-950 rounded-xl border border-zinc-800 flex items-center justify-between">
                          <div className="flex items-center gap-2.5 text-xs text-zinc-300">
                            <span>🇮🇳 India Filter</span>
                          </div>
                          <span className="font-mono text-xs font-bold text-rose-400">
                            {stats.excludedIndia.toLocaleString()} Excluded
                          </span>
                        </div>

                        <div className="p-3 bg-zinc-950 rounded-xl border border-zinc-800 flex items-center justify-between">
                          <div className="flex items-center gap-2.5 text-xs text-zinc-300">
                            <span>🇧🇩 Bangladesh Filter</span>
                          </div>
                          <span className="font-mono text-xs font-bold text-rose-400">
                            {stats.excludedBangladesh.toLocaleString()} Excluded
                          </span>
                        </div>

                        <div className="p-3 bg-zinc-950 rounded-xl border border-emerald-500/30 flex items-center justify-between">
                          <div className="flex items-center gap-2.5 text-xs text-zinc-300">
                            <span>🌐 Unknown Locations</span>
                          </div>
                          <span className="font-mono text-xs font-bold text-emerald-400">
                            {stats.unknownLocationCount.toLocaleString()} Retained
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="pt-4 border-t border-zinc-800 text-[11px] text-zinc-400 space-y-1">
                      <p>● Unknown channels are strictly retained per global rules.</p>
                      <p>● Exclusion checks execute automatically during scraper job processing.</p>
                    </div>
                  </div>
                </div>
              </div>
          )}

          {/* TAB: DATA AUDIT & INTEGRITY */}
          {activeTab === 'audit' && (
            <DataAuditDashboard
              creators={creators}
              onRefreshData={fetchData}
            />
          )}

          {/* TAB 2: LOCAL WORKER SETUP & CONNECTION CONTROL CENTER */}
          {activeTab === 'local_setup' && (
            <div className="space-y-6">
              {renderWorkerControlSection()}

              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-6">
                <div>
                  <h2 className="text-base font-black text-white flex items-center gap-2">
                    <Terminal className="w-5 h-5 text-amber-400" /> LOCAL BROWSER WORKER SETUP GUIDE
                  </h2>
                  <p className="text-xs text-zinc-400 mt-1">
                    Connect real Chrome browser scraper workers running directly on your physical computer
                  </p>
                </div>

                {/* Connection Status Box */}
                <div className={`p-5 rounded-2xl border ${stats.activeWorkers > 0 ? 'bg-emerald-950/20 border-emerald-500/40' : 'bg-amber-950/20 border-amber-500/40'} flex flex-col md:flex-row md:items-center justify-between gap-4`}>
                  <div className="flex items-center gap-3">
                    <div className={`p-3 rounded-xl ${stats.activeWorkers > 0 ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-400'}`}>
                      {stats.activeWorkers > 0 ? <CheckCircle2 className="w-7 h-7" /> : <AlertTriangle className="w-7 h-7 animate-pulse" />}
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white flex items-center gap-2">
                        {stats.activeWorkers > 0 ? (
                          <span className="text-emerald-400 font-black">🟢 {stats.activeWorkers} LOCAL WORKER(S) CONNECTED</span>
                        ) : (
                          <span className="text-amber-400 font-black">🔴 ZERO LOCAL WORKERS CONNECTED</span>
                        )}
                      </h3>
                      <p className="text-xs text-zinc-300 mt-1">
                        {stats.activeWorkers > 0
                          ? 'Real Chrome browser workers are polling search queue keywords and reporting leads.'
                          : 'Download the standalone agent package below and run it on your Windows/macOS PC.'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href="/api/discovery/download-local-agent-zip"
                      download="youtube-local-agent.zip"
                      className="px-5 py-2.5 bg-gradient-to-r from-amber-500 to-lime-500 hover:from-amber-400 hover:to-lime-400 text-zinc-950 font-black text-xs rounded-xl shadow-lg shadow-amber-500/20 flex items-center gap-2 transition-all"
                    >
                      <Download className="w-4 h-4" /> Download Agent ZIP Package
                    </a>
                    <a
                      href="/api/discovery/local-agent.js"
                      download="local_agent.js"
                      className="px-3.5 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-bold text-xs rounded-xl border border-zinc-700 flex items-center gap-1.5 transition-all"
                    >
                      <Download className="w-3.5 h-3.5 text-lime-400" /> local_agent.js
                    </a>
                    <a
                      href="/api/discovery/sqlite_leads_db.js"
                      download="sqlite_leads_db.js"
                      className="px-3.5 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-bold text-xs rounded-xl border border-zinc-700 flex items-center gap-1.5 transition-all"
                      title="Direct download of SQLite leads database engine to put in E:\scraper alongside local_agent.js"
                    >
                      <Download className="w-3.5 h-3.5 text-cyan-400" /> sqlite_leads_db.js
                    </a>
                  </div>
                </div>

                {/* Windows Local Worker Command Specific Section */}
                <div className="bg-zinc-950 border-2 border-amber-500/30 rounded-2xl p-6 space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-800 pb-4">
                    <div>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 uppercase mb-1.5">
                        Windows Command Prompt
                      </span>
                      <h3 className="text-base font-black text-white flex items-center gap-2">
                        <Terminal className="w-5 h-5 text-amber-400" /> LOCAL WORKER START COMMAND — WINDOWS
                      </h3>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        The local worker is located at: <code className="text-amber-300 font-mono font-bold bg-zinc-900 px-2 py-0.5 rounded border border-zinc-800">E:\scraper\local_agent.js</code>
                      </p>
                    </div>

                    <button
                      onClick={() => {
                        navigator.clipboard.writeText('cd /d E:\\scraper && node local_agent.js');
                        setCopiedSeq(true);
                        setTimeout(() => setCopiedSeq(false), 2000);
                      }}
                      className="px-4 py-2 bg-gradient-to-r from-amber-500 to-lime-500 hover:from-amber-400 hover:to-lime-400 text-zinc-950 font-black text-xs rounded-xl shadow-md shadow-amber-500/20 flex items-center gap-2 transition-all self-start sm:self-auto"
                    >
                      {copiedSeq ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {copiedSeq ? 'Sequence Copied!' : 'Copy Full Command Sequence'}
                    </button>
                  </div>

                  {/* Windows 3-Step Execution Sequence */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="bg-zinc-900/80 p-4 rounded-xl border border-zinc-800 space-y-2">
                      <div className="text-[11px] font-bold text-amber-400 uppercase tracking-wider flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-300 flex items-center justify-center text-[10px] font-black">1</span>
                        Open Command Prompt
                      </div>
                      <p className="text-xs text-zinc-300">
                        Press <kbd className="px-1.5 py-0.5 bg-zinc-800 border border-zinc-700 rounded text-[10px] font-mono text-zinc-200">Win + R</kbd>, type <code className="text-amber-300 font-mono">cmd</code>, and press Enter.
                      </p>
                    </div>

                    <div className="bg-zinc-900/80 p-4 rounded-xl border border-zinc-800 space-y-2">
                      <div className="text-[11px] font-bold text-lime-400 uppercase tracking-wider flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-lime-500/20 text-lime-300 flex items-center justify-center text-[10px] font-black">2</span>
                        Navigate to Scraper Directory
                      </div>
                      <div className="flex items-center justify-between bg-zinc-950 p-2 rounded-lg border border-zinc-800 font-mono text-xs text-lime-400">
                        <code>cd /d E:\scraper</code>
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText('cd /d E:\\scraper');
                            setCopiedCd(true);
                            setTimeout(() => setCopiedCd(false), 2000);
                          }}
                          className="p-1 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white"
                          title="Copy step 2"
                        >
                          {copiedCd ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>

                    <div className="bg-zinc-900/80 p-4 rounded-xl border border-zinc-800 space-y-2">
                      <div className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-300 flex items-center justify-center text-[10px] font-black">3</span>
                        Start Local Worker
                      </div>
                      <div className="flex items-center justify-between bg-zinc-950 p-2 rounded-lg border border-zinc-800 font-mono text-xs text-emerald-400">
                        <code>node local_agent.js</code>
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText('node local_agent.js');
                            setCopiedNode(true);
                            setTimeout(() => setCopiedNode(false), 2000);
                          }}
                          className="p-1 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white"
                          title="Copy step 3"
                        >
                          {copiedNode ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Full Command Sequence Block + Expected Result */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-bold text-zinc-400 uppercase tracking-wider">
                        <span>Full Command Sequence</span>
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText('cd /d E:\\scraper\nnode local_agent.js');
                            setCopiedSeq(true);
                            setTimeout(() => setCopiedSeq(false), 2000);
                          }}
                          className="text-amber-400 hover:text-amber-300 text-[11px] flex items-center gap-1"
                        >
                          {copiedSeq ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                          Copy
                        </button>
                      </div>
                      <div className="bg-zinc-900 p-3 rounded-xl border border-zinc-800 font-mono text-xs text-lime-400 space-y-1">
                        <div>cd /d E:\scraper</div>
                        <div>node local_agent.js</div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-xs font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Expected Result
                      </div>
                      <div className="bg-zinc-900/90 p-3 rounded-xl border border-emerald-500/30 font-mono text-xs text-emerald-300 space-y-0.5">
                        <div className="font-bold text-white">LOCAL WORKER</div>
                        <div className="text-emerald-400 font-bold">Connected</div>
                        <div className="text-zinc-300">Status: <span className="text-amber-300 font-bold">IDLE</span></div>
                      </div>
                    </div>
                  </div>

                  {/* Operational Rules Banner */}
                  <div className="p-3.5 bg-zinc-900 rounded-xl border border-zinc-800/90 text-xs text-zinc-300 space-y-1.5">
                    <div className="font-bold text-zinc-200 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-amber-400" /> Strict Operational Rules
                    </div>
                    <ul className="space-y-1 list-disc list-inside text-zinc-400 text-[11px]">
                      <li><strong className="text-zinc-200">Idle On Launch:</strong> The worker must <span className="text-amber-300 font-bold">NOT</span> automatically start scraping after launching.</li>
                      <li><strong className="text-zinc-200">Dashboard Control:</strong> Scraping begins <span className="text-lime-300 font-bold">only</span> after the user presses <span className="text-white font-bold">START</span> in the dashboard.</li>
                      <li><strong className="text-zinc-200">Startup Failure Protection:</strong> If the worker fails to start, it displays the actual terminal error and does <span className="text-rose-300 font-bold">NOT</span> report the worker as connected/running.</li>
                    </ul>
                  </div>
                </div>

                {/* Step-by-Step Instructions */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {/* Step 1 */}
                  <div className="bg-zinc-950 p-5 rounded-xl border border-zinc-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="w-7 h-7 rounded-full bg-amber-500/20 text-amber-400 font-black flex items-center justify-center text-xs">
                        1
                      </div>
                      <span className="text-[10px] uppercase font-mono text-zinc-500">Download Package</span>
                    </div>
                    <h3 className="text-sm font-bold text-white">Extract ZIP Archive</h3>
                    <p className="text-xs text-zinc-400">
                      Download <code className="text-amber-400 font-mono">youtube-local-agent.zip</code> and unzip into a local folder on your computer (e.g. <code className="text-zinc-300 font-mono">C:\youtube-agent</code>).
                    </p>
                    <a
                      href="/api/discovery/download-local-agent-zip"
                      download="youtube-local-agent.zip"
                      className="inline-flex items-center gap-1.5 text-xs text-amber-400 font-bold hover:underline"
                    >
                      <Download className="w-3.5 h-3.5" /> Download youtube-local-agent.zip
                    </a>
                  </div>

                  {/* Step 2 */}
                  <div className="bg-zinc-950 p-5 rounded-xl border border-zinc-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="w-7 h-7 rounded-full bg-lime-500/20 text-lime-400 font-black flex items-center justify-center text-xs">
                        2
                      </div>
                      <span className="text-[10px] uppercase font-mono text-zinc-500">Install Dependencies</span>
                    </div>
                    <h3 className="text-sm font-bold text-white">Run npm install</h3>
                    <p className="text-xs text-zinc-400">
                      Open Command Prompt or Terminal in that unzipped folder and install Puppeteer for Chrome automation:
                    </p>
                    <div className="bg-zinc-900 p-2.5 rounded-lg border border-zinc-800 text-[11px] font-mono text-lime-400">
                      npm install
                    </div>
                  </div>

                  {/* Step 3 */}
                  <div className="bg-zinc-950 p-5 rounded-xl border border-zinc-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="w-7 h-7 rounded-full bg-emerald-500/20 text-emerald-400 font-black flex items-center justify-center text-xs">
                        3
                      </div>
                      <span className="text-[10px] uppercase font-mono text-zinc-500">Start Worker</span>
                    </div>
                    <h3 className="text-sm font-bold text-white">Launch Local Agent</h3>
                    <p className="text-xs text-zinc-400">
                      Execute this command to launch 8 parallel workers connected to your hosted app:
                    </p>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(runAgentCommand);
                        setCopiedCmd(true);
                        setTimeout(() => setCopiedCmd(false), 2000);
                      }}
                      className="w-full bg-zinc-900 hover:bg-zinc-800 p-2.5 rounded-lg border border-zinc-800 text-[11px] font-mono text-lime-400 flex items-center justify-between text-left transition-all"
                    >
                      <span className="truncate">{runAgentCommand}</span>
                      {copiedCmd ? <Check className="w-4 h-4 text-emerald-400 shrink-0 ml-1" /> : <Copy className="w-4 h-4 shrink-0 text-zinc-400 ml-1" />}
                    </button>
                  </div>
                </div>

                {/* Connected Worker Instances Table */}
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-2">
                      <Cpu className="w-4 h-4 text-lime-400" /> Active Local Browser Workers ({workers.length})
                    </h3>
                    <span className="text-[11px] text-zinc-500">Auto-prunes disconnected workers after 15s</span>
                  </div>

                  <div className="overflow-x-auto border border-zinc-800 rounded-xl bg-zinc-950">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-zinc-900 text-zinc-400 uppercase text-[10px] tracking-wider border-b border-zinc-800">
                        <tr>
                          <th className="p-3.5">Worker ID / Host</th>
                          <th className="p-3.5">Research State / Stage</th>
                          <th className="p-3.5">Current Action</th>
                          <th className="p-3.5">Page URL</th>
                          <th className="p-3.5 text-right">Tasks</th>
                          <th className="p-3.5 text-right">Channels</th>
                          <th className="p-3.5 text-right">Heartbeat</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800 text-zinc-300">
                        {workers.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="p-8 text-center text-zinc-500">
                              No worker heartbeats received yet. Launch <code className="text-lime-400 font-mono">node local_agent.js</code> in CMD to connect your PC.
                            </td>
                          </tr>
                        ) : (
                          workers.map((w) => {
                            const badge = getWorkerStateBadge(w.state || w.detailedStatus, w.status);
                            return (
                              <tr key={w.workerId} className="hover:bg-zinc-900/50">
                                <td className="p-3.5 font-bold font-mono text-lime-400">
                                  {w.workerId}
                                  <div className="text-[10px] text-zinc-400 font-sans">{w.hostname} ({w.ip})</div>
                                </td>
                                <td className="p-3.5">
                                  <span
                                    className={`px-2 py-0.5 rounded text-[10px] font-bold border uppercase tracking-wider ${badge.bg}`}
                                  >
                                    ● {badge.label}
                                  </span>
                                  {w.state && w.state !== 'IDLE' && (
                                    <div className="text-[9px] font-mono text-zinc-400 mt-1 uppercase">
                                      Stage: <span className="text-lime-400 font-semibold">{w.state}</span>
                                    </div>
                                  )}
                                  {w.currentChannel && (
                                    <div className="text-[10px] font-medium text-amber-300 mt-1 truncate max-w-[140px]">
                                      Target: @{w.currentChannel.replace('@', '')}
                                    </div>
                                  )}
                                  {w.browserPid && (
                                    <div className="text-[10px] font-mono text-zinc-500 mt-0.5">PID: #{w.browserPid}</div>
                                  )}
                                </td>
                                <td className="p-3.5 text-zinc-200 text-[11px] max-w-[240px]">
                                  <div className="truncate font-medium">{w.currentAction || 'Standing by for search task'}</div>
                                  {w.currentKeyword && (
                                    <div className="text-[10px] text-zinc-400 font-mono mt-0.5 truncate">
                                      Keyword: "{w.currentKeyword}"
                                    </div>
                                  )}
                                </td>
                                <td className="p-3.5 font-mono text-[10px] text-zinc-400 max-w-[180px] truncate">
                                  {w.pageUrl || 'about:blank'}
                                </td>
                                <td className="p-3.5 text-right font-mono text-white">{w.tasksCompleted}</td>
                                <td className="p-3.5 text-right font-mono text-lime-400">{w.channelsDiscovered}</td>
                                <td className="p-3.5 text-right text-zinc-400 font-mono text-[11px]">
                                  {new Date(w.lastHeartbeat).toLocaleTimeString()}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: QUALIFIED LEADS */}
          {activeTab === 'leads' && (
            <div className="space-y-6">
              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-black text-white flex items-center gap-2">
                      <Flame className="w-5 h-5 text-emerald-400" /> QUALIFIED OUTREACH LEADS ({qualifiedLeadsList.length})
                    </h2>
                    <p className="text-xs text-zinc-400 mt-1">
                      Filtered high-value prospects meeting your exact subscriber, view, and engagement qualification rules
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => setActiveTab('settings')}
                      className="px-3.5 py-2 bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs rounded-xl border border-zinc-700 transition-all flex items-center gap-2"
                    >
                      <Sliders className="w-4 h-4 text-lime-400" /> Configure Criteria
                    </button>
                    <button
                      onClick={() => handleExportCompleteCSV(true)}
                      className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-black text-xs rounded-xl shadow-lg transition-all flex items-center gap-2"
                      title="Export all qualified leads from persistent database with all fields"
                    >
                      <FileSpreadsheet className="w-4 h-4" /> Export Qualified Leads CSV
                    </button>
                    <button
                      onClick={() => handleExportToGoogleSheets(true)}
                      className="px-3.5 py-2 bg-zinc-800 hover:bg-zinc-700 text-emerald-400 font-bold text-xs rounded-xl border border-zinc-700 transition-all flex items-center gap-2"
                      title="Directly create Google Sheet in your Drive with all qualified leads"
                    >
                      <ExternalLink className="w-4 h-4" /> Google Sheets
                    </button>
                  </div>
                </div>

                {/* Qualification Criteria Summary Pills */}
                <div className="flex flex-wrap items-center gap-2.5 p-3.5 bg-zinc-950 rounded-xl border border-zinc-800 text-xs">
                  <span className="text-zinc-400 font-bold">Active Criteria:</span>
                  <span className="px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-300 font-mono">
                    Min Subs: {leadSettings.minSubscribers.toLocaleString()}
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-300 font-mono">
                    Max Subs: {leadSettings.maxSubscribers > 0 ? leadSettings.maxSubscribers.toLocaleString() : 'Unlimited'}
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-300 font-mono">
                    Min Views: {leadSettings.minAvgViews.toLocaleString()}
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-300 font-mono">
                    Min Score: {leadSettings.minOpportunityScore}+
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-300 font-mono">
                    Max Inactive: {leadSettings.maxDaysSinceLastUpload} Days
                  </span>
                </div>

                {/* Grid of Qualified Leads */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {qualifiedLeadsList.length === 0 ? (
                    <div className="col-span-full p-12 text-center text-zinc-400 bg-zinc-950 rounded-xl border border-zinc-800 space-y-3">
                      <Flame className="w-10 h-10 text-zinc-600 mx-auto" />
                      <p className="text-sm font-bold text-white">No qualified leads matching criteria yet.</p>
                      <p className="text-xs text-zinc-500">Run a discovery cycle or adjust criteria threshold in Settings tab.</p>
                    </div>
                  ) : (
                    qualifiedLeadsList.map((c) => (
                      <div
                        key={c.id}
                        className="bg-zinc-950 border border-emerald-500/40 rounded-2xl p-5 space-y-4 hover:border-emerald-400 transition-all flex flex-col justify-between"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1">
                                🔥 QUALIFIED LEAD
                              </span>
                              <h3 className="text-base font-bold text-white">{c.channelName}</h3>
                              <div className="text-xs text-zinc-400 truncate max-w-[200px]">{c.category}</div>
                            </div>
                            <span className="px-3 py-1 rounded-full text-xs font-black bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 font-mono">
                              {c.opportunityScore}/100
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2 p-3 bg-zinc-900/80 rounded-xl text-xs font-mono">
                            <div>
                              <div className="text-[10px] text-zinc-400 font-sans">Subscribers</div>
                              <div className="font-bold text-white">
                                {typeof c.subscriberCount === 'number' ? c.subscriberCount.toLocaleString() : 'Not Disclosed'}
                              </div>
                            </div>
                            <div>
                              <div className="text-[10px] text-zinc-400 font-sans">Avg Views</div>
                              <div className="font-bold text-lime-400">
                                {typeof c.averageViews === 'number' ? c.averageViews.toLocaleString() : 'Unavailable'}
                              </div>
                            </div>
                          </div>

                          <div className="text-xs text-zinc-300 space-y-1">
                            <div className="flex items-center gap-2 text-zinc-400">
                              <span>🌐 {c.country}</span>
                              <span>•</span>
                              <span>{c.language}</span>
                            </div>
                          </div>

                          {/* Qualification Reasons List */}
                          {c.qualificationReasons && c.qualificationReasons.length > 0 && (
                            <div className="p-2.5 bg-zinc-900 rounded-lg text-[11px] text-zinc-400 space-y-1">
                              {c.qualificationReasons.slice(0, 2).map((r, i) => (
                                <div key={i} className="flex items-center gap-1.5 text-emerald-400/90">
                                  <Check className="w-3 h-3 shrink-0" />
                                  <span className="truncate">{r}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="pt-3 border-t border-zinc-800 flex items-center justify-between">
                          {c.publicBusinessEmail ? (
                            <button
                              onClick={() => copyToClipboard(c.publicBusinessEmail!, c.id)}
                              className="px-3 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 font-mono text-xs rounded-lg border border-emerald-500/30 font-bold transition-all flex items-center gap-1.5"
                            >
                              <Mail className="w-3.5 h-3.5" />
                              {copiedId === c.id ? 'Copied!' : c.publicBusinessEmail}
                            </button>
                          ) : (
                            <span className="text-xs text-zinc-500 italic">No email public</span>
                          )}

                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => {
                                setChatSelectedCreator(c);
                                setIsChatDrawerOpen(true);
                              }}
                              className="px-3 py-1.5 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 font-bold text-xs rounded-lg border border-blue-500/30 transition-all flex items-center gap-1"
                              title="Draft Outreach Pitch with Gemini"
                            >
                              <Sparkles className="w-3 h-3 text-cyan-400" />
                              <span>AI Outreach</span>
                            </button>

                            <a
                              href={c.channelUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1"
                            >
                              View <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: CREATORS & LEADS DATABASE */}
          {activeTab === 'channels' && (
            <div className="space-y-6">
              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-black text-white flex items-center gap-2">
                      <Globe className="w-5 h-5 text-lime-400" /> DISCOVERED CREATORS DATABASE ({creators.length})
                    </h2>
                    <p className="text-xs text-zinc-400 mt-1">
                      Global channel profiles deduplicated and categorized across search keywords
                    </p>
                  </div>

                  {/* View Mode Toggle & Export */}
                  <div className="flex items-center gap-3">
                    <div className="flex items-center bg-zinc-950 p-1 rounded-xl border border-zinc-800">
                      <button
                        onClick={() => setChannelViewMode('cards')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                          channelViewMode === 'cards'
                            ? 'bg-lime-500 text-zinc-950 shadow-md shadow-lime-500/20'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        <Grid className="w-3.5 h-3.5" /> Cards
                      </button>
                      <button
                        onClick={() => setChannelViewMode('table')}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                          channelViewMode === 'table'
                            ? 'bg-lime-500 text-zinc-950 shadow-md shadow-lime-500/20'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        <List className="w-3.5 h-3.5" /> Table
                      </button>
                    </div>

                    <button
                      onClick={() => handleExportCompleteCSV(false)}
                      className="flex items-center gap-2 px-3.5 py-2 bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs rounded-xl border border-zinc-700 transition-all cursor-pointer"
                      title="Export complete stored database of unique channels"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-400" /> Export Complete CSV ({stats.channelsDiscovered || creators.length})
                    </button>
                    <button
                      onClick={() => handleExportToGoogleSheets(false)}
                      className="flex items-center gap-2 px-3.5 py-2 bg-zinc-800 hover:bg-zinc-700 text-emerald-400 font-bold text-xs rounded-xl border border-zinc-700 transition-all cursor-pointer"
                      title="Export complete stored database directly to Google Sheets"
                    >
                      <ExternalLink className="w-4 h-4" /> Google Sheets
                    </button>
                  </div>
                </div>

                {/* Selection and Action Toolbar (Parts 6 & 7) */}
                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-zinc-800/80">
                  <button
                    onClick={handleSelectAllCreators}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 hover:text-white font-bold text-xs rounded-xl border border-zinc-700 transition-all cursor-pointer"
                  >
                    <CheckSquare className="w-3.5 h-3.5 text-lime-400" />
                    {selectedCreatorIds.size === creators.length && creators.length > 0 ? 'Deselect All' : 'Select All'}
                  </button>

                  {selectedCreatorIds.size > 0 && (
                    <span className="text-xs font-mono font-bold text-lime-400 bg-lime-950/60 border border-lime-500/40 px-2.5 py-1.5 rounded-xl animate-in fade-in">
                      Selected: {selectedCreatorIds.size}
                    </span>
                  )}

                  <button
                    onClick={handleExportSelectedCSV}
                    disabled={selectedCreatorIds.size === 0}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-lime-500 hover:bg-lime-400 disabled:bg-zinc-800 disabled:text-zinc-600 disabled:border-zinc-800 text-zinc-950 font-black text-xs rounded-xl shadow-md transition-all border border-lime-400 disabled:shadow-none cursor-pointer disabled:cursor-not-allowed"
                    title="Export selected creators as normal UTF-8 CSV"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Selected CSV
                  </button>

                  <button
                    onClick={handleDeleteSelectedCreators}
                    disabled={selectedCreatorIds.size === 0 || isDeletingSelected}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-800 hover:bg-rose-500/20 disabled:bg-zinc-800/50 text-zinc-300 hover:text-rose-400 disabled:text-zinc-600 font-bold text-xs rounded-xl border border-zinc-700 hover:border-rose-500/30 transition-all cursor-pointer disabled:cursor-not-allowed"
                    title="Delete selected creators from current session workspace (SQLite remains safe)"
                  >
                    {isDeletingSelected ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    Delete Selected
                  </button>

                  <button
                    onClick={handleDeleteAllCreators}
                    disabled={creators.length === 0 || isDeletingAll}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-800 hover:bg-rose-500/20 disabled:bg-zinc-800/50 text-zinc-300 hover:text-rose-400 disabled:text-zinc-600 font-bold text-xs rounded-xl border border-zinc-700 hover:border-rose-500/30 transition-all cursor-pointer disabled:cursor-not-allowed"
                    title="Clear all creators from current session workspace (SQLite remains safe)"
                  >
                    {isDeletingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                    Delete All
                  </button>

                  <button
                    onClick={handleOpenRestoreModal}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-cyan-400 hover:text-cyan-300 font-bold text-xs rounded-xl border border-zinc-700 hover:border-cyan-500/40 transition-all ml-auto cursor-pointer"
                    title="Restore previous discovery run or historical creators from database"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore
                  </button>
                </div>

                {/* Filter Bar */}
                <div className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                    <div className="md:col-span-2 relative">
                      <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        placeholder="Search creator name, category, or country..."
                        value={channelSearch}
                        onChange={(e) => setChannelSearch(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-white placeholder-zinc-500 focus:outline-none"
                      />
                    </div>

                    <select
                      value={selectedCountry}
                      onChange={(e) => setSelectedCountry(e.target.value)}
                      className="px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-zinc-300 focus:outline-none"
                    >
                      <option value="All">All Countries</option>
                      {countryStats.map((c) => (
                        <option key={c.country} value={c.country}>
                          {c.flag} {c.country} ({c.count})
                        </option>
                      ))}
                    </select>

                    <select
                      value={minScore}
                      onChange={(e) => setMinScore(parseInt(e.target.value, 10))}
                      className="px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-zinc-300 focus:outline-none"
                    >
                      <option value={0}>Any Opportunity Score</option>
                      <option value={60}>Score 60+ (Qualified Prospect)</option>
                      <option value={80}>Score 80+ (High Priority)</option>
                    </select>

                    <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={leadOnlyFilter}
                        onChange={(e) => setLeadOnlyFilter(e.target.checked)}
                        className="rounded border-zinc-700 text-lime-500 focus:ring-0"
                      />
                      <span className="font-bold text-emerald-400">Qualified Leads Only</span>
                    </label>
                  </div>
                </div>

                {/* Cards View vs Table View */}
                {channelViewMode === 'cards' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {creators.length === 0 ? (
                      <div className="col-span-full p-12 text-center text-zinc-400 bg-zinc-950 rounded-xl border border-zinc-800">
                        No creator channels found matching active filters.
                      </div>
                    ) : (
                      creators.map((c) => (
                        <div
                          key={c.id}
                          className="bg-zinc-950 border border-zinc-800 rounded-xl p-5 space-y-4 hover:border-lime-500/40 transition-all flex flex-col justify-between"
                        >
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={selectedCreatorIds.has(c.channelId || c.id)}
                                  onChange={() => handleToggleSelectCreator(c.channelId || c.id)}
                                  className="mt-1 rounded border-zinc-700 bg-zinc-900 text-lime-500 focus:ring-0 cursor-pointer"
                                />
                                <div>
                                  <h3 className="text-sm font-bold text-white hover:text-lime-400 transition-colors">
                                    {c.channelName}
                                  </h3>
                                  <div className="text-[11px] text-zinc-400 truncate max-w-[180px]">{c.category}</div>
                                </div>
                              </div>
                              <span
                                className={`px-2.5 py-1 rounded-full text-xs font-black border ${
                                  c.leadStatus === 'EXCLUDED' || c.country === 'India' || c.country === 'Bangladesh'
                                    ? 'bg-rose-500/20 text-rose-400 border-rose-500/40'
                                    : c.isLead
                                    ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40'
                                    : 'bg-zinc-800 text-zinc-400 border-zinc-700'
                                }`}
                              >
                                {c.leadStatus === 'EXCLUDED' || c.country === 'India' || c.country === 'Bangladesh'
                                  ? 'EXCLUDED'
                                  : `${c.opportunityScore}/100 ${c.isLead ? '🔥' : ''}`}
                              </span>
                            </div>

                            <div className="grid grid-cols-2 gap-2 p-2.5 bg-zinc-900 rounded-lg text-xs">
                              <div>
                                <div className="text-[10px] text-zinc-400">Subscribers</div>
                                <div className="font-bold text-white">
                                  {typeof c.subscriberCount === 'number' ? c.subscriberCount.toLocaleString() : 'Not Disclosed'}
                                </div>
                              </div>
                              <div>
                                <div className="text-[10px] text-zinc-400">Avg Views</div>
                                <div className="font-bold text-lime-400">
                                  {typeof c.averageViews === 'number' ? c.averageViews.toLocaleString() : 'Unavailable'}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 text-xs text-zinc-400">
                              <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800">
                                🌐 {c.country}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800">
                                {c.language}
                              </span>
                            </div>
                          </div>

                          <div className="pt-3 border-t border-zinc-800 flex items-center justify-between text-xs">
                            {c.publicBusinessEmail ? (
                              <button
                                onClick={() => copyToClipboard(c.publicBusinessEmail!, c.id)}
                                className="flex items-center gap-1.5 text-emerald-400 font-mono hover:underline"
                              >
                                <Mail className="w-3.5 h-3.5" />
                                {c.publicBusinessEmail}
                              </button>
                            ) : (
                              <span className="text-zinc-500 italic">No email public</span>
                            )}

                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => {
                                  setChatSelectedCreator(c);
                                  setIsChatDrawerOpen(true);
                                }}
                                className="p-1.5 hover:bg-zinc-800 rounded text-zinc-400 hover:text-cyan-400"
                                title="Analyze with Gemini Copilot"
                              >
                                <Sparkles className="w-4 h-4" />
                              </button>
                              <a
                                href={c.channelUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="p-1.5 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white"
                                title="View Channel"
                              >
                                <ExternalLink className="w-4 h-4" />
                              </a>
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-zinc-800 rounded-xl bg-zinc-950">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-zinc-900 text-zinc-400 uppercase text-[10px] tracking-wider border-b border-zinc-800">
                        <tr>
                          <th className="p-3.5 w-10 text-center">
                            <input
                              type="checkbox"
                              checked={selectedCreatorIds.size === creators.length && creators.length > 0}
                              onChange={handleSelectAllCreators}
                              className="rounded border-zinc-700 bg-zinc-900 text-lime-500 focus:ring-0 cursor-pointer"
                              title={selectedCreatorIds.size === creators.length ? 'Deselect All' : 'Select All'}
                            />
                          </th>
                          <th className="p-3.5">Channel</th>
                          <th className="p-3.5">Country</th>
                          <th className="p-3.5">Verification</th>
                          <th className="p-3.5 text-right">Subscribers</th>
                          <th className="p-3.5 text-right">Avg Views</th>
                          <th className="p-3.5">Email</th>
                          <th className="p-3.5 text-center">Score</th>
                          <th className="p-3.5 text-center">Status</th>
                          <th className="p-3.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800 text-zinc-300">
                        {creators.map((c) => (
                          <tr key={c.id} className="hover:bg-zinc-900/50">
                            <td className="p-3.5 text-center">
                              <input
                                type="checkbox"
                                checked={selectedCreatorIds.has(c.channelId || c.id)}
                                onChange={() => handleToggleSelectCreator(c.channelId || c.id)}
                                className="rounded border-zinc-700 bg-zinc-900 text-lime-500 focus:ring-0 cursor-pointer"
                              />
                            </td>
                            <td className="p-3.5 font-bold text-white">{c.channelName}</td>
                            <td className="p-3.5 text-zinc-400">{c.country}</td>
                            <td className="p-3.5">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-black ${
                                c.verificationStatus === 'VERIFIED'
                                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                  : c.verificationStatus === 'DEMO_DATA'
                                  ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                                  : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                              }`}>
                                {c.verificationStatus || (c.subscriberCount !== null ? 'VERIFIED' : 'PARTIALLY_VERIFIED')}
                              </span>
                            </td>
                            <td className="p-3.5 text-right font-mono text-white">
                              {typeof c.subscriberCount === 'number' ? c.subscriberCount.toLocaleString() : 'Not Disclosed'}
                            </td>
                            <td className="p-3.5 text-right font-mono text-lime-400">
                              {typeof c.averageViews === 'number' ? c.averageViews.toLocaleString() : 'Unavailable'}
                            </td>
                            <td className="p-3.5 font-mono text-emerald-400">{c.publicBusinessEmail || '—'}</td>
                            <td className="p-3.5 text-center font-bold text-emerald-400">{c.opportunityScore}</td>
                            <td className="p-3.5 text-center">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                c.leadStatus === 'EXCLUDED' || c.country === 'India' || c.country === 'Bangladesh'
                                  ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                                  : c.isLead
                                  ? 'bg-emerald-500/20 text-emerald-400'
                                  : 'bg-zinc-800 text-zinc-400'
                              }`}>
                                {c.leadStatus === 'EXCLUDED' || c.country === 'India' || c.country === 'Bangladesh'
                                  ? 'EXCLUDED'
                                  : c.isLead
                                  ? 'QUALIFIED'
                                  : 'DISCOVERED'}
                              </span>
                            </td>
                            <td className="p-3.5 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  onClick={() => {
                                    setChatSelectedCreator(c);
                                    setIsChatDrawerOpen(true);
                                  }}
                                  title="Analyze with Gemini Copilot"
                                  className="p-1.5 text-zinc-400 hover:text-cyan-400 hover:bg-zinc-800 rounded-lg transition-all"
                                >
                                  <Sparkles className="w-4 h-4 inline" />
                                </button>
                                <a
                                  href={c.channelUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="p-1.5 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition-all"
                                >
                                  <ExternalLink className="w-4 h-4 inline" />
                                </a>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: KEYWORDS QUEUE */}
          {activeTab === 'keywords' && (
            <div className="space-y-6">
              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-black text-white flex items-center gap-2">
                      <Search className="w-5 h-5 text-lime-400" /> KEYWORDS DISCOVERY QUEUE ({keywords.length})
                    </h2>
                    <p className="text-xs text-zinc-400 mt-1">
                      Search term targets processed by local Chrome worker instances
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      onClick={handleExpandWorldwide}
                      disabled={isExpanding}
                      className="flex items-center gap-2 px-3.5 py-2 bg-gradient-to-r from-cyan-500 to-blue-500 text-zinc-950 font-black text-xs rounded-xl shadow-lg transition-all"
                    >
                      <Plus className="w-4 h-4" /> Expand 50+ Worldwide Terms
                    </button>
                    <button
                      onClick={() => setBulkKeywordModal(true)}
                      className="flex items-center gap-2 px-3.5 py-2 bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs rounded-xl border border-zinc-700 transition-all"
                    >
                      Bulk Add Keywords
                    </button>
                  </div>
                </div>

                {/* Add Single Keyword Form */}
                <form onSubmit={handleAddKeyword} className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-zinc-950 p-4 rounded-xl border border-zinc-800">
                  <input
                    type="text"
                    placeholder="Enter YouTube search term (e.g. travel vlog Germany)..."
                    value={newKeywordInput}
                    onChange={(e) => setNewKeywordInput(e.target.value)}
                    className="md:col-span-2 px-3.5 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-lime-500 font-medium"
                  />
                  <select
                    value={newKeywordNiche}
                    onChange={(e) => setNewKeywordNiche(e.target.value)}
                    className="px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-zinc-300 focus:outline-none font-medium"
                  >
                    <option value="Tech & Media">Tech & Media</option>
                    <option value="Travel & Vlogs">Travel & Vlogs</option>
                    <option value="Business & Finance">Business & Finance</option>
                    <option value="Coding & Dev">Coding & Dev</option>
                    <option value="Health & Fitness">Health & Fitness</option>
                  </select>
                  <button
                    type="submit"
                    className="px-4 py-2 bg-lime-500 hover:bg-lime-400 text-zinc-950 font-black text-xs rounded-lg transition-all"
                  >
                    Add Keyword
                  </button>
                </form>

                {/* Keyword Table */}
                <div className="overflow-x-auto border border-zinc-800 rounded-xl bg-zinc-950">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-zinc-900 text-zinc-400 uppercase text-[10px] tracking-wider border-b border-zinc-800">
                      <tr>
                        <th className="p-3.5">Keyword</th>
                        <th className="p-3.5">Niche</th>
                        <th className="p-3.5">Status</th>
                        <th className="p-3.5 text-right">Channels Found</th>
                        <th className="p-3.5 text-right">Updated</th>
                        <th className="p-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800 text-zinc-300">
                      {filteredKeywords.map((k) => (
                        <tr key={k.id} className="hover:bg-zinc-900/50">
                          <td className="p-3.5 font-bold text-white">{k.keyword}</td>
                          <td className="p-3.5 text-zinc-400">{k.niche}</td>
                          <td className="p-3.5">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                k.status === 'COMPLETED'
                                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                                  : k.status === 'RUNNING'
                                  ? 'bg-lime-500/10 text-lime-400 border-lime-500/30 animate-pulse'
                                  : k.status === 'FAILED'
                                  ? 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                                  : 'bg-zinc-800 text-zinc-400 border-zinc-700'
                              }`}
                            >
                              {k.status}
                            </span>
                          </td>
                          <td className="p-3.5 text-right font-mono font-bold text-lime-400">{k.channelsCount}</td>
                          <td className="p-3.5 text-right text-zinc-400 text-[11px]">
                            {new Date(k.updatedAt).toLocaleTimeString()}
                          </td>
                          <td className="p-3.5 text-right space-x-2">
                            <button
                              onClick={() => handleKeywordAction('retry', k.id)}
                              className="p-1 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleKeywordAction('delete', k.id)}
                              className="p-1 hover:bg-rose-500/20 rounded text-rose-400"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: BROWSER WORKERS */}
          {activeTab === 'workers' && (
            <div className="space-y-6">
              {renderWorkerControlSection()}

              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-black text-white flex items-center gap-2">
                      <Cpu className="w-5 h-5 text-lime-400" /> BROWSER WORKER SWARM ({workers.length})
                    </h2>
                    <p className="text-xs text-zinc-400 mt-1">
                      Active Chrome scraper instances communicating via heartbeat
                    </p>
                  </div>

                  <button
                    onClick={() => setActiveTab('local_setup')}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-black text-xs rounded-xl shadow-lg flex items-center gap-2"
                  >
                    <Terminal className="w-4 h-4" /> Connect More Workers
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {workers.length === 0 ? (
                    <div className="col-span-full p-12 text-center text-zinc-400 bg-zinc-950 rounded-xl border border-zinc-800 space-y-2">
                      <Cpu className="w-8 h-8 text-zinc-600 mx-auto" />
                      <p className="text-sm font-bold text-white">No active workers connected.</p>
                      <p className="text-xs text-zinc-500">Go to Local Worker Setup tab to connect worker instance.</p>
                    </div>
                  ) : (
                    workers.map((w) => {
                      const badge = getWorkerStateBadge(w.state || w.detailedStatus, w.status);
                      return (
                        <div
                          key={w.workerId}
                          className="bg-zinc-950 border border-zinc-800 rounded-xl p-5 space-y-3"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-sm font-bold text-lime-400">{w.workerId}</span>
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold border uppercase tracking-wider ${badge.bg}`}>
                              ● {badge.label}
                            </span>
                          </div>
                          <div className="text-xs text-zinc-300 space-y-1.5">
                            <p className="flex justify-between">
                              <span className="text-zinc-500">Hostname:</span>
                              <span className="font-mono text-zinc-300">{w.hostname}</span>
                            </p>
                            <p className="flex justify-between">
                              <span className="text-zinc-500">Stage:</span>
                              <span className="font-mono font-bold text-lime-400 uppercase">{w.state || 'IDLE'}</span>
                            </p>
                            {w.currentChannel && (
                              <p className="flex justify-between">
                                <span className="text-zinc-500">Target Channel:</span>
                                <span className="text-amber-300 font-medium truncate max-w-[150px]">@{w.currentChannel.replace('@', '')}</span>
                              </p>
                            )}
                            {w.currentKeyword && (
                              <p className="flex justify-between">
                                <span className="text-zinc-500">Keyword:</span>
                                <span className="text-zinc-300 truncate max-w-[150px]">"{w.currentKeyword}"</span>
                              </p>
                            )}
                            <p className="flex justify-between">
                              <span className="text-zinc-500">Type:</span>
                              <span className="uppercase text-cyan-400 font-bold">{w.type}</span>
                            </p>
                            <p className="flex justify-between">
                              <span className="text-zinc-500">Tasks Completed:</span>
                              <span className="font-mono text-white font-bold">{w.tasksCompleted}</span>
                            </p>
                            <p className="flex justify-between">
                              <span className="text-zinc-500">Channels Found:</span>
                              <span className="font-mono text-lime-400 font-bold">{w.channelsDiscovered}</span>
                            </p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 7: LIVE LOGS */}
          {activeTab === 'activity' && (
            <div className="space-y-6">
              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-6">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-black text-white flex items-center gap-2">
                      <ActivityIcon className="w-5 h-5 text-lime-400" /> LIVE ACTIVITY LOGS
                    </h2>
                    <p className="text-xs text-zinc-400 mt-1">
                      Real-time extraction events from active scraper worker threads
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => setIsFeedPaused(!isFeedPaused)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all border ${
                        isFeedPaused
                          ? 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                          : 'bg-zinc-800 text-zinc-300 border-zinc-700'
                      }`}
                    >
                      {isFeedPaused ? '▶ Resume Feed' : '⏸ Pause Feed'}
                    </button>
                    <button
                      onClick={() => setLogs([])}
                      className="px-3.5 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-bold text-xs rounded-xl border border-zinc-700 transition-all"
                    >
                      Clear Logs
                    </button>
                  </div>
                </div>

                <div className="bg-zinc-950 rounded-xl border border-zinc-800 p-4 font-mono text-xs space-y-2 max-h-[600px] overflow-y-auto">
                  {filteredLogs.length === 0 ? (
                    <div className="text-zinc-500 text-center py-8">Activity log stream is quiet...</div>
                  ) : (
                    filteredLogs.map((log) => (
                      <div
                        key={log.id}
                        className="flex items-start gap-3 p-2 rounded hover:bg-zinc-900/60 border-b border-zinc-900/50"
                      >
                        <span
                          className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                            log.level === 'success'
                              ? 'bg-emerald-400'
                              : log.level === 'warning'
                              ? 'bg-amber-400'
                              : log.level === 'error'
                              ? 'bg-rose-400'
                              : 'bg-blue-400'
                          }`}
                        ></span>
                        <span className="text-zinc-500 shrink-0 font-sans text-[11px]">
                          {log.timestamp}
                        </span>
                        {log.workerId && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-zinc-800 text-lime-400 shrink-0">
                            {log.workerId}
                          </span>
                        )}
                        <span className="text-zinc-200">{log.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 8: SETTINGS & LEAD CRITERIA */}
          {activeTab === 'settings' && (
            <div className="space-y-6">
              {renderWorkerControlSection()}

              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-6">
                <div>
                  <h2 className="text-base font-black text-white flex items-center gap-2">
                    <Sliders className="w-5 h-5 text-lime-400" /> SYSTEM SETTINGS & LEAD QUALIFICATION
                  </h2>
                  <p className="text-xs text-zinc-400 mt-1">
                    Configure qualification thresholds, exclusion rules, and data exports
                  </p>
                </div>

                {/* Lead Qualification Criteria Form */}
                <form onSubmit={handleSaveLeadSettings} className="bg-zinc-950 p-6 rounded-xl border border-emerald-500/30 space-y-5">
                  <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                    <h3 className="text-xs font-black uppercase tracking-wider text-emerald-400 flex items-center gap-2">
                      <Flame className="w-4 h-4 text-emerald-400" /> Lead Qualification Parameters
                    </h3>
                    <span className="text-[11px] text-zinc-400">
                      Changes apply immediately across all stored channels
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                    <div>
                      <label className="block text-zinc-300 font-bold mb-1">Min Subscribers</label>
                      <input
                        type="number"
                        value={formMinSubs}
                        onChange={(e) => setFormMinSubs(parseInt(e.target.value, 10) || 0)}
                        className="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-white font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-zinc-300 font-bold mb-1">Max Subscribers (0 = No Max)</label>
                      <input
                        type="number"
                        value={formMaxSubs}
                        onChange={(e) => setFormMaxSubs(parseInt(e.target.value, 10) || 0)}
                        className="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-white font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-zinc-300 font-bold mb-1">Min Average Views</label>
                      <input
                        type="number"
                        value={formMinViews}
                        onChange={(e) => setFormMinViews(parseInt(e.target.value, 10) || 0)}
                        className="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-white font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-zinc-300 font-bold mb-1">Min Opportunity Score (0-100)</label>
                      <input
                        type="number"
                        value={formMinScore}
                        onChange={(e) => setFormMinScore(parseInt(e.target.value, 10) || 0)}
                        className="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-white font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-zinc-300 font-bold mb-1">Max Days Since Last Upload</label>
                      <input
                        type="number"
                        value={formMaxDaysUpload}
                        onChange={(e) => setFormMaxDaysUpload(parseInt(e.target.value, 10) || 0)}
                        className="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-white font-mono"
                      />
                    </div>

                    <div className="flex items-center pt-5">
                      <label className="flex items-center gap-2 text-zinc-200 cursor-pointer font-bold">
                        <input
                          type="checkbox"
                          checked={formRequireEmail}
                          onChange={(e) => setFormRequireEmail(e.target.checked)}
                          className="rounded border-zinc-700 text-emerald-500"
                        />
                        Must Have Public Business Email
                      </label>
                    </div>
                  </div>

                  <div className="pt-3 flex justify-end">
                    <button
                      type="submit"
                      disabled={savingLeadSettings}
                      className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-black text-xs rounded-xl shadow-lg transition-all"
                    >
                      {savingLeadSettings ? 'Recalculating...' : 'Save & Recalculate Lead Qualifications'}
                    </button>
                  </div>
                </form>

                {/* Exports Center */}
                <div className="pt-4 border-t border-zinc-800 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                        Export Discovered Creator Database
                      </h3>
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        Exports the entire persistent database ({stats.channelsDiscovered || creators.length} unique channels) with all 39 verified data fields.
                      </p>
                    </div>
                    <span className="px-2.5 py-1 text-[10px] bg-lime-400/10 text-lime-400 border border-lime-400/30 rounded-lg font-mono font-bold self-start">
                      {stats.channelsDiscovered || creators.length} Stored Channels
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-3 pt-2">
                    <button
                      onClick={() => handleExportCompleteCSV(false)}
                      className="flex items-center gap-2 px-5 py-2.5 bg-lime-500 hover:bg-lime-400 text-zinc-950 font-black text-xs rounded-xl shadow-lg transition-all"
                    >
                      <FileSpreadsheet className="w-4 h-4" /> Export Complete CSV ({stats.channelsDiscovered || creators.length})
                    </button>
                    <button
                      onClick={() => handleExportToGoogleSheets(false)}
                      className="flex items-center gap-2 px-5 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-emerald-400 font-bold text-xs rounded-xl border border-zinc-700 shadow-lg transition-all"
                    >
                      <ExternalLink className="w-4 h-4" /> Export to Google Sheets
                    </button>
                    <button
                      onClick={() => handleExportCompleteCSV(true)}
                      className="flex items-center gap-2 px-4 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs rounded-xl border border-zinc-700 transition-all"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-400" /> Export Qualified Leads CSV ({stats.qualifiedLeads || 0})
                    </button>
                    <button
                      onClick={() => handleExportCompleteJSON(false)}
                      className="flex items-center gap-2 px-4 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs rounded-xl border border-zinc-700 transition-all"
                    >
                      <FileJson className="w-4 h-4 text-amber-400" /> Export JSON
                    </button>
                    <button
                      onClick={() => handleCopyGoogleSheetsTSV(false)}
                      className="flex items-center gap-2 px-4 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white font-bold text-xs rounded-xl border border-zinc-700 transition-all"
                    >
                      <Copy className="w-4 h-4 text-sky-400" /> Copy TSV for Google Sheets
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 9: GEMINI COPILOT & SEARCH GROUNDING */}
          {activeTab === 'gemini_copilot' && (
            <div className="h-[calc(100vh-140px)] min-h-[640px] flex flex-col">
              <GeminiChatbot
                discoveryStats={stats}
                selectedCreator={chatSelectedCreator}
                className="h-full"
              />
            </div>
          )}
        </main>
      </div>

      {/* Bulk Add Keywords Modal */}
      {bulkKeywordModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-white uppercase tracking-wider">
                Bulk Add Search Keywords
              </h3>
              <button
                onClick={() => setBulkKeywordModal(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-zinc-400">
              Paste search terms line-by-line (e.g. travel vlog Japan, tech review UK).
            </p>

            <textarea
              rows={8}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder="travel vlog Japan&#10;business podcast UK&#10;coding tutorial Germany"
              className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3 text-xs text-white placeholder-zinc-600 focus:outline-none focus:border-lime-500 font-mono"
            />

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                onClick={() => setBulkKeywordModal(false)}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-bold text-xs rounded-xl"
              >
                Cancel
              </button>
              <button
                onClick={handleBulkAddKeywords}
                className="px-5 py-2 bg-lime-500 hover:bg-lime-400 text-zinc-950 font-black text-xs rounded-xl shadow-lg"
              >
                Add Keywords
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Complete Dataset Export Progress Modal */}
      {exportProgress && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <FileSpreadsheet className="w-5 h-5 text-lime-400" />
                <h3 className="text-sm font-black text-white uppercase tracking-wider">
                  {exportProgress.isExporting
                    ? 'Exporting Database'
                    : exportProgress.error
                    ? 'Export Notice'
                    : 'Export Complete'}
                </h3>
              </div>
              {!exportProgress.isExporting && (
                <button
                  onClick={() => setExportProgress(null)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="space-y-3">
              <p className="text-sm font-semibold text-zinc-200">
                {exportProgress.stage}
              </p>

              {exportProgress.total > 0 && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs text-zinc-400 font-mono">
                    <span>Progress</span>
                    <span>
                      {exportProgress.loaded.toLocaleString()} / {exportProgress.total.toLocaleString()} (
                      {Math.min(
                        100,
                        Math.round((exportProgress.loaded / exportProgress.total) * 100)
                      )}
                      %)
                    </span>
                  </div>
                  <div className="w-full h-2 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-lime-400 transition-all duration-300 rounded-full"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            (exportProgress.loaded / Math.max(1, exportProgress.total)) * 100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {exportProgress.error && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-400 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Error during export</p>
                    <p className="text-red-300/80">{exportProgress.error}</p>
                  </div>
                </div>
              )}

              {exportProgress.createdSheetUrl && (
                <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl space-y-2">
                  <div className="flex items-center gap-2 text-xs text-emerald-400 font-bold">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Google Sheet Created Successfully</span>
                  </div>
                  <p className="text-xs text-zinc-300 truncate">
                    {exportProgress.createdSheetTitle}
                  </p>
                  <a
                    href={exportProgress.createdSheetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-xs rounded-lg transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open in Google Sheets
                  </a>
                </div>
              )}

              {exportProgress.success && !exportProgress.createdSheetUrl && (
                <div className="p-3 bg-lime-500/10 border border-lime-500/30 rounded-xl text-xs text-lime-400 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{exportProgress.success}</span>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-zinc-800">
              {!exportProgress.isExporting ? (
                <button
                  onClick={() => setExportProgress(null)}
                  className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs rounded-xl transition-all"
                >
                  Close
                </button>
              ) : (
                <div className="flex items-center gap-2 text-xs text-zinc-400 font-mono py-1">
                  <Loader2 className="w-4 h-4 animate-spin text-lime-400" />
                  <span>Processing complete database export...</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* RESTORE DISCOVERY SESSION MODAL */}
      {isRestoreModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl max-w-2xl w-full p-6 space-y-5 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-800 shrink-0">
              <div className="flex items-center gap-2.5">
                <RotateCcw className="w-5 h-5 text-cyan-400" />
                <div>
                  <h3 className="text-sm font-black text-white uppercase tracking-wider">
                    Restore Discovery Session
                  </h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Select a previous discovery run from saved disk files or load historical creators from SQLite.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsRestoreModalOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* List of Previous Runs */}
            <div className="flex-1 overflow-y-auto space-y-3 pr-1">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Previous Discovery Runs ({savedRunsList.length})
                </h4>
                <button
                  onClick={handleOpenRestoreModal}
                  disabled={loadingRuns}
                  className="text-[11px] text-zinc-400 hover:text-white flex items-center gap-1 transition-colors"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingRuns ? 'animate-spin' : ''}`} /> Refresh
                </button>
              </div>

              {loadingRuns ? (
                <div className="p-8 text-center text-zinc-500 flex flex-col items-center justify-center gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-cyan-400" />
                  <span className="text-xs">Scanning saved runs...</span>
                </div>
              ) : savedRunsList.length === 0 ? (
                <div className="p-8 text-center text-zinc-500 bg-zinc-950 rounded-xl border border-zinc-800 text-xs">
                  No previous run files found on disk yet. Run a discovery to generate timestamped runs!
                </div>
              ) : (
                <div className="space-y-2">
                  {savedRunsList.map((r: any) => (
                    <div
                      key={r.runId}
                      className="bg-zinc-950 border border-zinc-800 hover:border-cyan-500/40 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono font-bold text-white">{r.runId}</span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-black ${
                              r.status === 'COMPLETED'
                                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                : r.status === 'RUNNING'
                                ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                                : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                            }`}
                          >
                            {r.status || 'SAVED'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-400">
                          <span>📅 {r.startedAt ? new Date(r.startedAt).toLocaleString() : 'N/A'}</span>
                          <span className="text-lime-400 font-semibold">👥 {r.creatorsFound || 0} Creators</span>
                          <span>🔍 {r.keywordsProcessed || 0} Keywords</span>
                          {r.emailsFound > 0 && <span className="text-emerald-400">✉️ {r.emailsFound} Emails</span>}
                        </div>
                      </div>
                      <button
                        onClick={() => handleRestoreRun(r.runId)}
                        disabled={isRestoringRun}
                        className="px-3.5 py-1.5 bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-black font-bold text-xs rounded-lg transition-all shrink-0 flex items-center gap-1.5 shadow-md shadow-cyan-500/20 cursor-pointer"
                      >
                        {isRestoringRun ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                        Restore This Run
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Complete Historical Database Section */}
              <div className="mt-4 pt-4 border-t border-zinc-800 space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Full Persistent Database
                </h4>
                <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Globe className="w-4 h-4 text-lime-400" /> All Historical Stored Leads
                    </div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      Bulk-loads all historical deduplicated creators from SQLite into current workspace session.
                    </div>
                  </div>
                  <button
                    onClick={handleRestoreAllHistorical}
                    disabled={isRestoringRun}
                    className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-lime-400 font-bold text-xs rounded-xl border border-zinc-700 transition-all shrink-0 flex items-center gap-1.5 cursor-pointer"
                  >
                    {isRestoringRun ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
                    Restore All from SQLite
                  </button>
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-zinc-800 flex justify-end shrink-0">
              <button
                onClick={() => setIsRestoreModalOpen(false)}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-bold text-xs rounded-xl transition-all cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FLOATING LIVE SCRAPING HUD OVERLAY (AR-style glass HUD, automatically appears when scraping runs) */}
      <ScrapingHud
        scrapingState={
          stats.status === 'RUNNING'
            ? 'running'
            : stats.status === 'PAUSED'
            ? 'paused'
            : 'idle'
        }
        engineStats={stats}
        workers={workers}
        keywords={keywords}
        creators={creators}
        elapsedSeconds={elapsedSeconds}
      />

      {/* Floating Gemini Copilot Trigger Button */}
      <button
        onClick={() => setIsChatDrawerOpen(true)}
        className="fixed bottom-6 right-6 z-40 flex items-center gap-2 px-4 py-3 rounded-full bg-gradient-to-r from-blue-600 via-indigo-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 text-white font-bold text-xs shadow-xl shadow-blue-500/30 hover:scale-105 active:scale-95 transition-all"
        title="Open Gemini Creator Intelligence Copilot"
      >
        <Sparkles className="w-4 h-4 animate-pulse text-cyan-200" />
        <span>Gemini Copilot</span>
        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
      </button>

      {/* Floating Gemini Chat Drawer */}
      {isChatDrawerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/60 backdrop-blur-xs p-4 sm:p-6">
          <GeminiChatbot
            isFloating={true}
            discoveryStats={stats}
            selectedCreator={chatSelectedCreator}
            onClose={() => setIsChatDrawerOpen(false)}
          />
        </div>
      )}
    </div>
  );
};
