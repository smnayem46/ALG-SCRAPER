import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  GitFork,
  Play,
  Pause,
  Square,
  Plus,
  RefreshCw,
  Search,
  ExternalLink,
  Sliders,
  Trash2,
  Zap,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Tv,
  Layers,
  Sparkles,
  ArrowRight,
  Filter,
  Maximize2,
  Eye,
  UserCheck,
  ChevronRight,
  Info,
  Key,
  Users,
  History,
  Mail,
  XCircle,
  Loader2,
  Cpu,
  Monitor,
  Music,
} from 'lucide-react';
import {
  DiscoveryVideoNode,
  VideoRelationship,
  RecommendationGraphConfig,
  GraphStats,
  DiscoveryEngineMode,
  GraphDashboardStats,
} from '../types';
import { GraphKeywordManager } from './graph/GraphKeywordManager';
import { GraphChannelsTable } from './graph/GraphChannelsTable';
import { DiscoveryHistoryView } from './graph/DiscoveryHistoryView';
import { MusicFilterView } from './graph/MusicFilterView';
import { safeFetchJson } from '../utils/api';

interface RecommendationGraphViewProps {
  mode: DiscoveryEngineMode;
  engineStatus: string;
  onSetMode: (mode: DiscoveryEngineMode) => void;
  onControlAction: (action: 'START' | 'PAUSED' | 'STOPPED') => void;
}

export const RecommendationGraphView: React.FC<RecommendationGraphViewProps> = ({
  mode,
  engineStatus,
  onSetMode,
  onControlAction,
}) => {
  // Navigation Sub-Tabs
  const [activeTab, setActiveTab] = useState<'keywords' | 'channels' | 'visual' | 'history' | 'music'>('keywords');

  // Graph Data & Dashboard Stats State
  const [nodes, setNodes] = useState<DiscoveryVideoNode[]>([]);
  const [relationships, setRelationships] = useState<VideoRelationship[]>([]);
  const [dashboardStats, setDashboardStats] = useState<GraphDashboardStats>({
    totalKeywords: 0,
    pendingKeywords: 0,
    processingKeywords: 0,
    completedKeywords: 0,
    failedKeywords: 0,
    channelsFound: 0,
    uniqueChannels: 0,
    duplicateChannels: 0,
    emailsFound: 0,
    totalRuns: 0,
    activeRunId: null,
  });

  const [graphConfig, setGraphConfig] = useState<RecommendationGraphConfig>({
    maxDepth: 3,
    maxRecommendationsPerVideo: 5,
    maxTotalVideos: 5000,
    maxTotalChannels: null, // Unlimited by default
    maxRuntimeMinutes: 180,
  });

  // Discovery Controls State
  const [workersCount, setWorkersCount] = useState<number>(3);
  const [browserMode, setBrowserMode] = useState<'HEADLESS' | 'VISIBLE'>('HEADLESS');
  const [activeRunFilter, setActiveRunFilter] = useState<string | null>(null);
  const [selectedKeywordFilter, setSelectedKeywordFilter] = useState<string>('all');

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Visual Graph Filter & Search Controls
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDepth, setSelectedDepth] = useState<number | 'all'>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Seed Input State
  const [seedInput, setSeedInput] = useState('');
  const [isAddingSeeds, setIsAddingSeeds] = useState(false);
  const [showConfigModal, setShowConfigModal] = useState(false);

  // SVG Pan & Zoom State
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Fetch Dashboard Stats & Graph Data
  const fetchDashboardStats = async () => {
    try {
      const data = await safeFetchJson<{ success: boolean; stats: GraphDashboardStats }>(`/api/discovery/graph/stats?runId=${activeRunFilter || ''}`);
      if (data?.success && data.stats) {
        setDashboardStats(data.stats);
      }
    } catch (err) {
      console.error('Failed to fetch graph stats:', err);
    }
  };

  const fetchGraphData = async () => {
    try {
      const data = await safeFetchJson<{ success: boolean; nodes: DiscoveryVideoNode[]; relationships: VideoRelationship[]; config?: RecommendationGraphConfig }>('/api/discovery/graph/data');
      if (data?.success) {
        setNodes(data.nodes || []);
        setRelationships(data.relationships || []);
        if (data.config) setGraphConfig(data.config);
      }
    } catch (err) {
      console.error('Failed to fetch visual graph data:', err);
    }
  };

  useEffect(() => {
    fetchDashboardStats();
    fetchGraphData();
    const timer = setInterval(() => {
      fetchDashboardStats();
      fetchGraphData();
    }, 2500);
    return () => clearInterval(timer);
  }, [activeRunFilter]);

  // Start Discovery Run Action
  const handleStartRun = async () => {
    try {
      const data = await safeFetchJson<{ success: boolean }>('/api/discovery/graph/runs/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maxWorkers: workersCount,
          browserMode,
        }),
      });
      if (data?.success) {
        onControlAction('START');
        fetchDashboardStats();
      }
    } catch (err) {
      console.error('Start run error:', err);
    }
  };

  // Run Control Actions (Pause / Resume / Stop)
  const handleRunControl = async (action: 'PAUSE' | 'RESUME' | 'STOP') => {
    try {
      const data = await safeFetchJson<{ success: boolean }>('/api/discovery/graph/runs/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, runId: activeRunFilter }),
      });
      if (data?.success) {
        if (action === 'PAUSE') onControlAction('PAUSED');
        if (action === 'RESUME') onControlAction('START');
        if (action === 'STOP') onControlAction('STOPPED');
        fetchDashboardStats();
      }
    } catch (err) {
      console.error('Run control error:', err);
    }
  };

  // Handle Adding Seed Videos
  const handleAddSeeds = async () => {
    if (!seedInput.trim()) return;
    setIsAddingSeeds(true);
    setErrorMsg(null);

    const urls = seedInput
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const data = await safeFetchJson<{ success: boolean; error?: string }>('/api/discovery/graph/seeds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls, source: 'MANUAL' }),
      });
      if (data?.success) {
        setSeedInput('');
        fetchGraphData();
      } else {
        setErrorMsg(data?.error || 'Failed to add seeds');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Error submitting seed videos');
    } finally {
      setIsAddingSeeds(false);
    }
  };

  // Expand Graph from Specific Video
  const handleExpandFromVideo = async (videoId: string, videoUrl?: string) => {
    try {
      const data = await safeFetchJson<{ success: boolean }>('/api/discovery/graph/expand-from-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId, videoUrl }),
      });
      if (data?.success) {
        fetchGraphData();
      }
    } catch (err) {
      console.error('Expand from video error:', err);
    }
  };

  // Save Config Changes
  const handleSaveConfig = async (newCfg: Partial<RecommendationGraphConfig>) => {
    try {
      const updated = { ...graphConfig, ...newCfg };
      const data = await safeFetchJson<{ success: boolean; config: RecommendationGraphConfig }>('/api/discovery/graph/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      });
      if (data?.success && data.config) {
        setGraphConfig(data.config);
        setShowConfigModal(false);
      }
    } catch (err) {
      console.error('Config save error:', err);
    }
  };

  // Clear Graph Data
  const handleClearGraph = async () => {
    if (!window.confirm('Are you sure you want to clear the visual graph nodes?')) return;
    try {
      await fetch('/api/discovery/graph/clear', { method: 'POST' });
      fetchGraphData();
      setSelectedNodeId(null);
    } catch (err) {
      console.error('Clear graph error:', err);
    }
  };

  // Filtered Visual Nodes
  const filteredNodes = useMemo(() => {
    return nodes.filter((n) => {
      const matchesSearch =
        !searchQuery ||
        n.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        n.videoId.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (n.channelName && n.channelName.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesDepth = selectedDepth === 'all' || n.depth === selectedDepth;
      const matchesStatus = selectedStatus === 'all' || n.status === selectedStatus;

      return matchesSearch && matchesDepth && matchesStatus;
    });
  }, [nodes, searchQuery, selectedDepth, selectedStatus]);

  const selectedNode = useMemo(() => {
    return nodes.find((n) => n.videoId === selectedNodeId) || null;
  }, [nodes, selectedNodeId]);

  // Layout coordinates for SVG DAG Visualization
  const layoutNodes = useMemo(() => {
    const width = 1200;
    const height = 700;
    const marginX = 120;
    const marginY = 80;

    const depthGroups: Record<number, DiscoveryVideoNode[]> = {};
    nodes.forEach((node) => {
      const d = node.depth;
      if (!depthGroups[d]) depthGroups[d] = [];
      depthGroups[d].push(node);
    });

    const maxD = Math.max(...Object.keys(depthGroups).map(Number), 0);
    const colWidth = (width - marginX * 2) / Math.max(maxD, 1);

    const positions: Record<string, { x: number; y: number; node: DiscoveryVideoNode }> = {};

    Object.entries(depthGroups).forEach(([depthStr, groupNodes]) => {
      const depth = Number(depthStr);
      const x = marginX + depth * colWidth;
      const totalInGroup = groupNodes.length;
      const rowHeight = (height - marginY * 2) / (totalInGroup + 1);

      groupNodes.forEach((node, idx) => {
        const y = marginY + (idx + 1) * rowHeight;
        positions[node.videoId] = { x, y, node };
      });
    });

    return positions;
  }, [nodes]);

  // SVG Mouse Drag & Zoom
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.target !== svgRef.current && (e.target as HTMLElement).tagName !== 'svg') return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - transform.x, y: e.clientY - transform.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    setTransform((prev) => ({
      ...prev,
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y,
    }));
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
    setTransform((prev) => ({
      ...prev,
      scale: Math.max(0.3, Math.min(3, prev.scale * zoomFactor)),
    }));
  };

  const resetView = () => {
    setTransform({ x: 0, y: 0, scale: 1 });
  };

  const getDepthColor = (depth: number) => {
    switch (depth) {
      case 0:
        return { bg: 'bg-[#D1FF00]', stroke: '#D1FF00', fill: '#D1FF00' };
      case 1:
        return { bg: 'bg-cyan-400', stroke: '#22d3ee', fill: '#22d3ee' };
      case 2:
        return { bg: 'bg-purple-400', stroke: '#c084fc', fill: '#c084fc' };
      case 3:
        return { bg: 'bg-amber-400', stroke: '#fbbf24', fill: '#fbbf24' };
      default:
        return { bg: 'bg-rose-400', stroke: '#fb7185', fill: '#fb7185' };
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Engine Control Bar */}
      <div className="bg-[#111111] border border-white/10 p-4 rounded-xs shadow-lg flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-center space-x-3">
          <div className="p-2.5 bg-[#D1FF00] text-black rounded-xs font-black">
            <GitFork className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h2 className="text-lg font-black uppercase tracking-wider text-white">
                Recommendation Discovery Engine
              </h2>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-[#D1FF00] border border-[#D1FF00]/30 font-mono">
                GRAPH DISCOVERY V2.5
              </span>
            </div>
            <p className="text-xs text-white/60">
              Recursive YouTube recommendation graph & keyword discovery scraper
            </p>
          </div>
        </div>

        {/* Worker Controls */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Worker Count Dropdown */}
          <div className="flex items-center space-x-1.5 bg-black p-1 border border-white/10 rounded-xs font-mono text-xs">
            <Cpu className="w-3.5 h-3.5 text-[#D1FF00] ml-1.5" />
            <span className="text-white/60 text-[10px] uppercase font-bold">Workers:</span>
            <select
              value={workersCount}
              onChange={(e) => setWorkersCount(Number(e.target.value))}
              className="bg-transparent text-white font-bold focus:outline-none cursor-pointer pr-1"
            >
              {[1, 2, 3, 4, 5, 8, 10, 15, 20].map((w) => (
                <option key={w} value={w} className="bg-zinc-900 text-white">
                  {w} Workers
                </option>
              ))}
            </select>
          </div>

          {/* Browser Mode Dropdown */}
          <div className="flex items-center space-x-1.5 bg-black p-1 border border-white/10 rounded-xs font-mono text-xs">
            <Monitor className="w-3.5 h-3.5 text-cyan-400 ml-1.5" />
            <span className="text-white/60 text-[10px] uppercase font-bold">Browser:</span>
            <select
              value={browserMode}
              onChange={(e) => setBrowserMode(e.target.value as 'HEADLESS' | 'VISIBLE')}
              className="bg-transparent text-white font-bold focus:outline-none cursor-pointer pr-1"
            >
              <option value="HEADLESS" className="bg-zinc-900 text-white">Headless</option>
              <option value="VISIBLE" className="bg-zinc-900 text-white">Visible Window</option>
            </select>
          </div>

          {/* Start / Pause / Resume / Stop Controls */}
          <div className="flex items-center space-x-2">
            {engineStatus === 'RUNNING' ? (
              <button
                onClick={() => handleRunControl('PAUSE')}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-black font-extrabold uppercase text-xs tracking-wider rounded-xs flex items-center space-x-1.5 transition-colors cursor-pointer shadow-md"
              >
                <Pause className="w-4 h-4 fill-current" />
                <span>PAUSE</span>
              </button>
            ) : engineStatus === 'PAUSED' ? (
              <button
                onClick={() => handleRunControl('RESUME')}
                className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold uppercase text-xs tracking-wider rounded-xs flex items-center space-x-1.5 transition-colors cursor-pointer shadow-md"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>RESUME</span>
              </button>
            ) : (
              <button
                onClick={handleStartRun}
                className="px-4 py-2 bg-[#D1FF00] hover:bg-[#b8e600] text-black font-extrabold uppercase text-xs tracking-wider rounded-xs flex items-center space-x-1.5 transition-colors shadow-md cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>START DISCOVERY</span>
              </button>
            )}

            <button
              onClick={() => handleRunControl('STOP')}
              className="px-3 py-2 bg-red-950/80 hover:bg-red-900 border border-red-500/30 text-red-400 font-bold uppercase text-xs rounded-xs flex items-center space-x-1 transition-colors cursor-pointer"
              title="Stop discovery engine"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>STOP</span>
            </button>

            <button
              onClick={() => setShowConfigModal(true)}
              className="p-2 bg-white/5 hover:bg-white/10 text-white border border-white/10 rounded-xs transition-colors cursor-pointer"
              title="Configure Settings"
            >
              <Sliders className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Live Graph Dashboard Statistics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 xl:grid-cols-10 gap-3">
        <div className="bg-zinc-900 border border-zinc-800 p-3 rounded-lg font-mono">
          <div className="flex items-center justify-between text-zinc-400 text-[10px] uppercase">
            <span>Total KW</span>
            <Key className="w-3.5 h-3.5 text-[#D1FF00]" />
          </div>
          <div className="text-lg font-bold text-white mt-1">{dashboardStats.totalKeywords || 0}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">Graph Keywords</div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 p-3 rounded-lg font-mono">
          <div className="flex items-center justify-between text-zinc-400 text-[10px] uppercase">
            <span>Pending</span>
            <Clock className="w-3.5 h-3.5 text-zinc-400" />
          </div>
          <div className="text-lg font-bold text-zinc-300 mt-1">{dashboardStats.pendingKeywords || 0}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">In Queue</div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 p-3 rounded-lg font-mono">
          <div className="flex items-center justify-between text-zinc-400 text-[10px] uppercase">
            <span>Processing</span>
            <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin" />
          </div>
          <div className="text-lg font-bold text-blue-400 mt-1">{dashboardStats.processingKeywords || 0}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">Active Scraping</div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 p-3 rounded-lg font-mono">
          <div className="flex items-center justify-between text-zinc-400 text-[10px] uppercase">
            <span>Completed</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="text-lg font-bold text-emerald-400 mt-1">{dashboardStats.completedKeywords || 0}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">Finished KW</div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 p-3 rounded-lg font-mono">
          <div className="flex items-center justify-between text-zinc-400 text-[10px] uppercase">
            <span>Failed</span>
            <XCircle className="w-3.5 h-3.5 text-rose-400" />
          </div>
          <div className="text-lg font-bold text-rose-400 mt-1">{dashboardStats.failedKeywords || 0}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">Scrape Errors</div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 p-3 rounded-lg font-mono">
          <div className="flex items-center justify-between text-zinc-400 text-[10px] uppercase">
            <span>Channels</span>
            <Users className="w-3.5 h-3.5 text-cyan-400" />
          </div>
          <div className="text-lg font-bold text-cyan-400 mt-1">{dashboardStats.channelsFound || 0}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">Total Raw Hits</div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 p-3 rounded-lg font-mono">
          <div className="flex items-center justify-between text-zinc-400 text-[10px] uppercase">
            <span>Unique</span>
            <Users className="w-3.5 h-3.5 text-[#D1FF00]" />
          </div>
          <div className="text-lg font-bold text-[#D1FF00] mt-1">{dashboardStats.uniqueChannels || 0}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">Deduplicated</div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 p-3 rounded-lg font-mono">
          <div className="flex items-center justify-between text-zinc-400 text-[10px] uppercase">
            <span>Duplicates</span>
            <Layers className="w-3.5 h-3.5 text-purple-400" />
          </div>
          <div className="text-lg font-bold text-purple-400 mt-1">{dashboardStats.duplicateChannels || 0}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">Cross-mapped</div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 p-3 rounded-lg font-mono">
          <div className="flex items-center justify-between text-zinc-400 text-[10px] uppercase">
            <span>Emails</span>
            <Mail className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="text-lg font-bold text-emerald-400 mt-1">{dashboardStats.emailsFound || 0}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">Public Emails</div>
        </div>

        <div className="bg-zinc-900 border border-zinc-800 p-3 rounded-lg font-mono">
          <div className="flex items-center justify-between text-zinc-400 text-[10px] uppercase">
            <span>Music Filtered</span>
            <Music className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div className="text-lg font-bold text-amber-400 mt-1">{dashboardStats.musicFiltered || 0}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">Songs Excluded</div>
        </div>
      </div>

      {/* Sub-Navigation Navigation Bar */}
      <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
        <div className="flex items-center space-x-2">
          <button
            onClick={() => setActiveTab('keywords')}
            className={`px-4 py-2 font-bold text-xs rounded-lg transition-all flex items-center space-x-2 cursor-pointer ${
              activeTab === 'keywords'
                ? 'bg-[#D1FF00] text-black shadow-md'
                : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-400 border border-zinc-800'
            }`}
          >
            <Key className="w-4 h-4" />
            <span>Keyword Manager ({dashboardStats.totalKeywords || 0})</span>
          </button>

          <button
            onClick={() => setActiveTab('channels')}
            className={`px-4 py-2 font-bold text-xs rounded-lg transition-all flex items-center space-x-2 cursor-pointer ${
              activeTab === 'channels'
                ? 'bg-[#D1FF00] text-black shadow-md'
                : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-400 border border-zinc-800'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Discovered Channels ({dashboardStats.uniqueChannels || 0})</span>
          </button>

          <button
            onClick={() => setActiveTab('visual')}
            className={`px-4 py-2 font-bold text-xs rounded-lg transition-all flex items-center space-x-2 cursor-pointer ${
              activeTab === 'visual'
                ? 'bg-[#D1FF00] text-black shadow-md'
                : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-400 border border-zinc-800'
            }`}
          >
            <GitFork className="w-4 h-4" />
            <span>Visual Recommendation Graph ({nodes.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('history')}
            className={`px-4 py-2 font-bold text-xs rounded-lg transition-all flex items-center space-x-2 cursor-pointer ${
              activeTab === 'history'
                ? 'bg-[#D1FF00] text-black shadow-md'
                : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-400 border border-zinc-800'
            }`}
          >
            <History className="w-4 h-4" />
            <span>Discovery Runs History ({dashboardStats.totalRuns || 0})</span>
          </button>

          <button
            onClick={() => setActiveTab('music')}
            className={`px-4 py-2 font-bold text-xs rounded-lg transition-all flex items-center space-x-2 cursor-pointer ${
              activeTab === 'music'
                ? 'bg-[#D1FF00] text-black shadow-md'
                : 'bg-zinc-900 hover:bg-zinc-800 text-amber-400 border border-amber-500/30'
            }`}
          >
            <Music className="w-4 h-4 text-amber-400" />
            <span>Music Filter ({dashboardStats.musicFiltered || 0})</span>
          </button>
        </div>

        {activeRunFilter && (
          <div className="flex items-center gap-2 bg-[#D1FF00]/10 border border-[#D1FF00]/30 px-3 py-1 rounded-lg text-xs text-[#D1FF00]">
            <Filter className="w-3.5 h-3.5" />
            <span>Run Filter Active: {activeRunFilter}</span>
            <button
              onClick={() => setActiveRunFilter(null)}
              className="text-zinc-400 hover:text-white ml-1 font-bold"
            >
              ✕
            </button>
          </div>
        )}
      </div>

      {/* Main Tab Content */}
      {activeTab === 'keywords' && (
        <GraphKeywordManager
          activeRunId={activeRunFilter}
          onKeywordsUpdated={() => {
            fetchDashboardStats();
          }}
        />
      )}

      {activeTab === 'channels' && (
        <GraphChannelsTable
          runId={activeRunFilter}
          selectedKeywordFilter={selectedKeywordFilter}
          onFilterChange={(kw) => setSelectedKeywordFilter(kw)}
        />
      )}

      {activeTab === 'history' && (
        <DiscoveryHistoryView
          activeRunId={activeRunFilter}
          onSelectRun={(runId) => {
            setActiveRunFilter(runId);
            fetchDashboardStats();
          }}
        />
      )}

      {activeTab === 'music' && <MusicFilterView />}

      {activeTab === 'visual' && (
        <div className="space-y-4">
          {/* Seed Input Bar */}
          <div className="bg-[#111111] border border-white/10 p-4 rounded-xs">
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold uppercase tracking-wider text-white flex items-center space-x-2">
                <Tv className="w-4 h-4 text-[#D1FF00]" />
                <span>Add Seed Video URLs / Video IDs for Recommendation Exploration</span>
              </label>
              <span className="text-[11px] text-white/40 font-mono">
                e.g. https://www.youtube.com/watch?v=dQw4w9WgXcQ
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <textarea
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                placeholder="Paste YouTube Video URLs or IDs here..."
                className="flex-1 bg-black border border-white/15 rounded-xs p-2 text-xs text-white placeholder-white/30 font-mono focus:border-[#D1FF00] focus:outline-none resize-y min-h-[42px]"
                rows={1}
              />
              <button
                onClick={handleAddSeeds}
                disabled={isAddingSeeds || !seedInput.trim()}
                className="px-5 py-2.5 bg-[#D1FF00] hover:bg-[#b8e600] disabled:opacity-40 text-black font-extrabold uppercase text-xs rounded-xs flex items-center justify-center space-x-2 transition-colors cursor-pointer shadow-md whitespace-nowrap"
              >
                {isAddingSeeds ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                <span>ADD SEED VIDEOS</span>
              </button>
            </div>
            {errorMsg && <p className="text-xs text-red-400 mt-2 font-mono">❌ {errorMsg}</p>}
          </div>

          {/* Interactive Visual Graph Stage & Controls */}
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
            {/* Main Canvas / SVG Area */}
            <div className="lg:col-span-3 bg-[#0a0a0a] border border-white/10 rounded-xs overflow-hidden relative min-h-[600px] flex flex-col">
              {/* Canvas Toolbar */}
              <div className="bg-[#111111] border-b border-white/10 p-2.5 flex flex-wrap items-center justify-between gap-2 z-10">
                <div className="flex items-center space-x-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter graph nodes..."
                      className="bg-black border border-white/15 rounded-xs pl-8 pr-3 py-1.5 text-xs text-white placeholder-white/30 font-mono focus:border-[#D1FF00] focus:outline-none w-48"
                    />
                  </div>

                  <select
                    value={selectedDepth}
                    onChange={(e) => setSelectedDepth(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                    className="bg-black border border-white/15 text-white text-xs font-mono rounded-xs px-2 py-1.5 focus:border-[#D1FF00] focus:outline-none"
                  >
                    <option value="all">All Depths</option>
                    <option value={0}>Depth 0 (Seeds)</option>
                    <option value={1}>Depth 1</option>
                    <option value={2}>Depth 2</option>
                    <option value={3}>Depth 3+</option>
                  </select>

                  <select
                    value={selectedStatus}
                    onChange={(e) => setSelectedStatus(e.target.value)}
                    className="bg-black border border-white/15 text-white text-xs font-mono rounded-xs px-2 py-1.5 focus:border-[#D1FF00] focus:outline-none"
                  >
                    <option value="all">All Statuses</option>
                    <option value="PENDING">Pending</option>
                    <option value="PROCESSING">Processing</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="FAILED">Failed</option>
                  </select>
                </div>

                <div className="flex items-center space-x-2 font-mono text-xs">
                  <button
                    onClick={resetView}
                    className="px-2.5 py-1 bg-white/5 hover:bg-white/10 text-white/70 hover:text-white rounded-xs border border-white/10 transition-colors flex items-center space-x-1"
                    title="Reset Zoom & Pan"
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span>Reset View</span>
                  </button>

                  <button
                    onClick={handleClearGraph}
                    className="px-2.5 py-1 bg-red-950/50 hover:bg-red-900/60 text-red-400 rounded-xs border border-red-500/30 transition-colors flex items-center space-x-1 cursor-pointer"
                    title="Clear graph nodes"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear Graph</span>
                  </button>
                </div>
              </div>

              {/* Interactive SVG Canvas */}
              <div
                className="flex-1 relative overflow-hidden cursor-grab active:cursor-grabbing bg-[#080808]"
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onWheel={handleWheel}
              >
                <div
                  className="absolute inset-0 pointer-events-none opacity-10"
                  style={{
                    backgroundImage: `radial-gradient(circle, #ffffff 1px, transparent 1px)`,
                    backgroundSize: '24px 24px',
                  }}
                />

                {nodes.length === 0 ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                    <GitFork className="w-12 h-12 text-white/20 mb-3 animate-pulse" />
                    <h3 className="text-base font-bold text-white uppercase tracking-wider">
                      No Seed Videos in Recommendation Graph
                    </h3>
                    <p className="text-xs text-white/50 max-w-md mt-1 mb-4">
                      Add one or more seed YouTube video URLs above or import keywords into the Keyword Manager to start discovering channels.
                    </p>
                    <button
                      onClick={() => setSeedInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ')}
                      className="px-4 py-2 bg-[#D1FF00] text-black font-extrabold uppercase text-xs rounded-xs"
                    >
                      Load Sample Seed Video
                    </button>
                  </div>
                ) : (
                  <svg
                    ref={svgRef}
                    className="w-full h-full min-h-[550px]"
                    style={{
                      cursor: isDragging ? 'grabbing' : 'grab',
                    }}
                  >
                    <g transform={`translate(${transform.x}, ${transform.y}) scale(${transform.scale})`}>
                      {relationships.map((rel) => {
                        const source = layoutNodes[rel.parentVideoId];
                        const target = layoutNodes[rel.childVideoId];
                        if (!source || !target) return null;

                        const isHighlighted =
                          selectedNodeId === rel.parentVideoId || selectedNodeId === rel.childVideoId;

                        return (
                          <g key={rel.id}>
                            <line
                              x1={source.x}
                              y1={source.y}
                              x2={target.x}
                              y2={target.y}
                              stroke={isHighlighted ? '#D1FF00' : 'rgba(255,255,255,0.15)'}
                              strokeWidth={isHighlighted ? 2.5 : 1}
                              strokeDasharray={isHighlighted ? 'none' : '4 4'}
                            />
                          </g>
                        );
                      })}

                      {filteredNodes.map((node) => {
                        const pos = layoutNodes[node.videoId];
                        if (!pos) return null;

                        const isSelected = selectedNodeId === node.videoId;
                        const styleColors = getDepthColor(node.depth);

                        return (
                          <g
                            key={node.videoId}
                            transform={`translate(${pos.x}, ${pos.y})`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedNodeId(node.videoId);
                            }}
                            className="cursor-pointer group"
                          >
                            {isSelected && (
                              <circle
                                r="28"
                                fill="none"
                                stroke="#D1FF00"
                                strokeWidth="3"
                                className="animate-pulse"
                              />
                            )}

                            <circle
                              r="20"
                              fill="#111111"
                              stroke={styleColors.stroke}
                              strokeWidth={node.depth === 0 ? '3' : '2'}
                            />

                            <text
                              textAnchor="middle"
                              dy="4"
                              fill="#FFFFFF"
                              fontSize="10"
                              fontWeight="bold"
                              fontFamily="monospace"
                            >
                              {node.depth === 0 ? '🌱' : `D${node.depth}`}
                            </text>

                            <foreignObject x="-70" y="24" width="140" height="40">
                              <div className="text-center font-mono text-[9px] text-white/90 truncate bg-black/90 px-1.5 py-0.5 border border-white/20 rounded-xs shadow-md group-hover:border-[#D1FF00] transition-colors">
                                <div className="truncate font-bold text-white">{node.title || node.videoId}</div>
                                {node.channelName && (
                                  <div className="text-white/50 text-[8px] truncate">{node.channelName}</div>
                                )}
                              </div>
                            </foreignObject>
                          </g>
                        );
                      })}
                    </g>
                  </svg>
                )}

                <div className="absolute bottom-3 left-3 bg-black/90 border border-white/15 p-2 rounded-xs font-mono text-[10px] text-white/70 space-y-1 backdrop-blur-sm pointer-events-none">
                  <div className="text-[9px] uppercase font-bold text-white/40 mb-1">Graph Legend</div>
                  <div className="flex items-center space-x-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#D1FF00] inline-block" />
                    <span>Depth 0 (Seed Video)</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 inline-block" />
                    <span>Depth 1 Recommendation</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-purple-400 inline-block" />
                    <span>Depth 2 Recommendation</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block" />
                    <span>Depth 3+ Deep Recommendation</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Selected Node Drawer */}
            <div className="bg-[#111111] border border-white/10 rounded-xs p-4 space-y-4 flex flex-col justify-between">
              {selectedNode ? (
                <div className="space-y-4 font-mono">
                  <div className="flex items-center justify-between border-b border-white/10 pb-3">
                    <div className="flex items-center space-x-2">
                      <span className={`px-2 py-0.5 text-[10px] font-black rounded-xs ${getDepthColor(selectedNode.depth).bg} text-black`}>
                        DEPTH {selectedNode.depth}
                      </span>
                      <span className="text-xs font-bold text-white uppercase">
                        {selectedNode.depth === 0 ? 'Root Seed' : 'Recommended Node'}
                      </span>
                    </div>
                    <button onClick={() => setSelectedNodeId(null)} className="text-white/40 hover:text-white">
                      ✕
                    </button>
                  </div>

                  <div>
                    <h4 className="text-sm font-black text-white leading-snug line-clamp-2">
                      {selectedNode.title || `Video ${selectedNode.videoId}`}
                    </h4>
                    <a
                      href={selectedNode.videoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-[#D1FF00] hover:underline flex items-center space-x-1 mt-1 truncate"
                    >
                      <span>{selectedNode.videoId}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>

                  {selectedNode.channelName && (
                    <div className="bg-black/60 border border-white/10 p-2.5 rounded-xs space-y-1">
                      <div className="text-[10px] uppercase text-white/40">Channel Creator</div>
                      <div className="text-xs font-bold text-white">{selectedNode.channelName}</div>
                      {selectedNode.channelUrl && (
                        <a
                          href={selectedNode.channelUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[10px] text-cyan-400 hover:underline flex items-center space-x-1"
                        >
                          <span>View YouTube Channel</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="bg-black/40 p-2 rounded-xs border border-white/5">
                      <div className="text-[9px] uppercase text-white/40">Status</div>
                      <div className={`font-bold uppercase text-[11px] ${selectedNode.status === 'COMPLETED' ? 'text-emerald-400' : selectedNode.status === 'PROCESSING' ? 'text-[#D1FF00] animate-pulse' : 'text-blue-400'}`}>
                        {selectedNode.status}
                      </div>
                    </div>

                    <div className="bg-black/40 p-2 rounded-xs border border-white/5">
                      <div className="text-[9px] uppercase text-white/40">Recommendations</div>
                      <div className="font-bold text-white text-[11px]">
                        {selectedNode.recommendationsCount || 0} discovered
                      </div>
                    </div>
                  </div>

                  <button
                    onClick={() => handleExpandFromVideo(selectedNode.videoId, selectedNode.videoUrl)}
                    className="w-full py-2.5 bg-[#D1FF00] hover:bg-[#b8e600] text-black font-extrabold uppercase text-xs rounded-xs flex items-center justify-center space-x-2 transition-colors cursor-pointer shadow-md"
                  >
                    <GitFork className="w-4 h-4" />
                    <span>EXPAND GRAPH FROM THIS VIDEO</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center text-center text-white/40 font-mono py-12 space-y-2">
                  <Info className="w-8 h-8 text-white/20" />
                  <p className="text-xs">Select any video node in the graph canvas to inspect relationship details and expand discovery.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Config Settings Modal */}
      {showConfigModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#111111] border border-white/20 p-6 rounded-xs max-w-md w-full space-y-4 font-mono text-xs">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-sm font-black text-white uppercase tracking-wider flex items-center space-x-2">
                <Sliders className="w-4 h-4 text-[#D1FF00]" />
                <span>Recommendation Graph Settings</span>
              </h3>
              <button onClick={() => setShowConfigModal(false)} className="text-white/40 hover:text-white">
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-white/60 text-[11px] uppercase mb-1">
                  Maximum Exploration Depth (Default 3)
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={graphConfig.maxDepth}
                  onChange={(e) => setGraphConfig({ ...graphConfig, maxDepth: Number(e.target.value) })}
                  className="w-full bg-black border border-white/20 rounded-xs p-2 text-white font-mono focus:border-[#D1FF00] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-white/60 text-[11px] uppercase mb-1">
                  Max Recommendations per Video (Default 5)
                </label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={graphConfig.maxRecommendationsPerVideo}
                  onChange={(e) => setGraphConfig({ ...graphConfig, maxRecommendationsPerVideo: Number(e.target.value) })}
                  className="w-full bg-black border border-white/20 rounded-xs p-2 text-white font-mono focus:border-[#D1FF00] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-white/60 text-[11px] uppercase mb-1">
                  Max Total Videos in Graph
                </label>
                <input
                  type="number"
                  min={10}
                  max={50000}
                  value={graphConfig.maxTotalVideos}
                  onChange={(e) => setGraphConfig({ ...graphConfig, maxTotalVideos: Number(e.target.value) })}
                  className="w-full bg-black border border-white/20 rounded-xs p-2 text-white font-mono focus:border-[#D1FF00] focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-white/60 text-[11px] uppercase">
                    Max Total Channels to Discover
                  </label>
                  {graphConfig.maxTotalChannels === null ? (
                    <span className="px-1.5 py-0.5 rounded-xs bg-[#D1FF00]/20 text-[#D1FF00] border border-[#D1FF00]/40 text-[9px] font-bold uppercase tracking-wider">
                      ♾️ Unlimited
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded-xs bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[9px] font-bold uppercase tracking-wider">
                      Capped at {graphConfig.maxTotalChannels.toLocaleString()}
                    </span>
                  )}
                </div>

                <div className="space-y-2">
                  <select
                    value={
                      graphConfig.maxTotalChannels === null
                        ? 'unlimited'
                        : [500, 1000, 2000, 5000, 10000, 25000].includes(graphConfig.maxTotalChannels)
                        ? String(graphConfig.maxTotalChannels)
                        : 'custom'
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === 'unlimited') {
                        setGraphConfig({ ...graphConfig, maxTotalChannels: null });
                      } else if (val === 'custom') {
                        setGraphConfig({ ...graphConfig, maxTotalChannels: graphConfig.maxTotalChannels || 2000 });
                      } else {
                        setGraphConfig({ ...graphConfig, maxTotalChannels: Number(val) });
                      }
                    }}
                    className="w-full bg-black border border-white/20 rounded-xs p-2 text-white font-mono focus:border-[#D1FF00] focus:outline-none cursor-pointer"
                  >
                    <option value="unlimited">Unlimited (No Limit — Recommended)</option>
                    <option value="500">500 Channels</option>
                    <option value="1000">1,000 Channels</option>
                    <option value="2000">2,000 Channels</option>
                    <option value="5000">5,000 Channels</option>
                    <option value="10000">10,000 Channels</option>
                    <option value="25000">25,000 Channels</option>
                    <option value="custom">Custom Limit...</option>
                  </select>

                  {graphConfig.maxTotalChannels !== null && (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={10}
                        max={1000000}
                        placeholder="Enter channel limit (e.g. 5000)"
                        value={graphConfig.maxTotalChannels || ''}
                        onChange={(e) => {
                          const val = e.target.value === '' ? null : Number(e.target.value);
                          setGraphConfig({ ...graphConfig, maxTotalChannels: val });
                        }}
                        className="flex-1 bg-black border border-white/20 rounded-xs p-2 text-white font-mono focus:border-[#D1FF00] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setGraphConfig({ ...graphConfig, maxTotalChannels: null })}
                        className="px-2.5 py-2 bg-white/10 hover:bg-[#D1FF00] hover:text-black text-white rounded-xs text-[10px] font-bold uppercase transition-colors shrink-0"
                        title="Set to Unlimited"
                      >
                        Set Unlimited
                      </button>
                    </div>
                  )}

                  {graphConfig.maxTotalChannels === null ? (
                    <div className="p-2 bg-[#D1FF00]/10 border border-[#D1FF00]/30 rounded-xs text-[10px] text-[#D1FF00] space-y-0.5 leading-relaxed">
                      <div className="font-bold flex items-center gap-1">
                        <span>♾️ Unlimited Mode Active</span>
                      </div>
                      <p className="text-white/70">
                        The discovery engine will run continuously beyond 2,000, 5,000, 10,000+ unique creators without count restrictions.
                      </p>
                    </div>
                  ) : (
                    <p className="text-white/40 text-[10px]">
                      Engine will pause automatically when database reaches {graphConfig.maxTotalChannels.toLocaleString()} unique creators.
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end space-x-2 pt-2 border-t border-white/10">
              <button
                onClick={() => setShowConfigModal(false)}
                className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white rounded-xs uppercase text-xs font-bold"
              >
                Cancel
              </button>
              <button
                onClick={() => handleSaveConfig(graphConfig)}
                className="px-4 py-2 bg-[#D1FF00] text-black font-extrabold rounded-xs uppercase text-xs"
              >
                Save Settings
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
