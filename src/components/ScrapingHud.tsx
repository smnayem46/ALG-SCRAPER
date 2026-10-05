import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Search,
  Tv,
  Users,
  Copy,
  Globe,
  ShieldCheck,
  Mail,
  Flame,
  Database,
  Radio,
  Pause,
  X,
  GripHorizontal,
} from 'lucide-react';
import { EngineStats, DiscoveryWorker, DiscoveryKeyword, DiscoveryCreator } from '../types';

export type ScrapingHudState = 'idle' | 'running' | 'paused';

export interface ScrapingHudStats {
  keyword?: string | null;
  activeWorkerId?: string | null;
  activeStage?: string;
  videosFound: number;
  channelsExtracted: number;
  duplicatesCount: number;
  countryExcludedCount: number;
  emailsFound: number;
  qualifiedLeads: number;
  uniqueCreators: number;
  workers?: Array<{
    id: string;
    status: 'idle' | 'running' | 'busy' | 'error' | 'paused';
    label?: string;
  }>;
}

export interface ScrapingHudProps {
  /** Primary state: 'idle' | 'running' | 'paused' */
  scrapingState?: ScrapingHudState;
  /** Primary statistics summary */
  stats?: ScrapingHudStats;
  /** Direct engine stats props for backward compatibility */
  engineStats?: EngineStats;
  workers?: DiscoveryWorker[];
  keywords?: DiscoveryKeyword[];
  creators?: DiscoveryCreator[];
  elapsedSeconds?: number;
  onClose?: () => void;
}

type StageKey =
  | 'search'
  | 'video'
  | 'channel'
  | 'dedupe'
  | 'country'
  | 'verify'
  | 'email'
  | 'qualify'
  | 'unique';

interface StageNode {
  key: StageKey;
  label: string;
  x: number;
  y: number;
  icon: React.ReactNode;
}

export const ScrapingHud: React.FC<ScrapingHudProps> = ({
  scrapingState: explicitState,
  stats: explicitStats,
  engineStats,
  workers = [],
  keywords = [],
  creators = [],
  elapsedSeconds = 0,
  onClose,
}) => {
  // Normalize state from either explicit prop or engineStats
  const currentState: ScrapingHudState = useMemo(() => {
    if (explicitState) return explicitState;
    if (!engineStats) return 'idle';
    if (engineStats.status === 'RUNNING') return 'running';
    if (engineStats.status === 'PAUSED') return 'paused';
    return 'idle';
  }, [explicitState, engineStats]);

  const isRunning = currentState === 'running';
  const isPaused = currentState === 'paused';
  const hasActiveScrape = isRunning || isPaused;

  // Mount & opacity state for smooth glass entrance / exit
  const [mounted, setMounted] = useState<boolean>(hasActiveScrape);
  const [opacity, setOpacity] = useState<number>(0);
  const [isDismissed, setIsDismissed] = useState<boolean>(false);

  // Dragging support
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragRef = useRef<{ startX: number; startY: number; initX: number; initY: number }>({
    startX: 0,
    startY: 0,
    initX: 0,
    initY: 0,
  });
  const hudRef = useRef<HTMLDivElement>(null);

  // Re-open if scraping restarts
  useEffect(() => {
    if (hasActiveScrape) {
      setIsDismissed(false);
    }
  }, [hasActiveScrape]);

  // Entrance & Exit transitions
  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (hasActiveScrape && !isDismissed) {
      setMounted(true);
      timer = setTimeout(() => {
        setOpacity(1);
      }, 50);
    } else {
      setOpacity(0);
      timer = setTimeout(() => {
        setMounted(false);
      }, 650);
    }
    return () => clearTimeout(timer);
  }, [hasActiveScrape, isDismissed]);

  // Derive consolidated statistics
  const activeWorker = useMemo(() => {
    return (
      workers.find(
        (w) =>
          w.status === 'RUNNING' ||
          (w.status as string) === 'BUSY' ||
          (w.state && w.state !== 'IDLE' && w.state !== 'PAUSED')
      ) ||
      workers[0] ||
      null
    );
  }, [workers]);

  const liveKeyword = useMemo(() => {
    if (explicitStats?.keyword) return explicitStats.keyword;
    if (activeWorker?.currentKeyword && activeWorker.currentKeyword.trim()) {
      return activeWorker.currentKeyword;
    }
    const runningKw = keywords.find((k) => k.status === 'RUNNING');
    if (runningKw) return runningKw.keyword;
    return null;
  }, [explicitStats, activeWorker, keywords]);

  const activeStageKey = useMemo<StageKey>(() => {
    if (explicitStats?.activeStage) {
      return (explicitStats.activeStage.toLowerCase() as StageKey) || 'search';
    }
    if (!isRunning) return 'search';

    for (const w of workers) {
      const state = (w.state || '').toUpperCase();
      if (state.includes('SEARCH') || state === 'RUNNING') return 'search';
      if (state.includes('VIDEO') || state.includes('RESULTS')) return 'video';
      if (state.includes('READING_CHANNEL') || state.includes('PAGE')) return 'channel';
      if (state.includes('DEDUPE') || state.includes('SAVING') || state.includes('RECORDING')) return 'dedupe';
      if (state.includes('DESCRIPTION') || state.includes('COUNTRY') || state.includes('VERIFYING_CHANNEL')) return 'country';
      if (state.includes('VALIDATING') || state.includes('SUBS')) return 'verify';
      if (state.includes('EMAIL')) return 'email';
      if (state.includes('QUALIFY')) return 'qualify';
    }

    if ((engineStats?.videosProcessed || 0) > 0 && (engineStats?.channelsDiscovered || 0) === 0) return 'video';
    if ((engineStats?.channelsDiscovered || 0) > 0) return 'channel';
    return 'search';
  }, [explicitStats, isRunning, workers, engineStats]);

  const videosFound = explicitStats?.videosFound ?? engineStats?.videosProcessed ?? 0;
  const channelsExtracted =
    explicitStats?.channelsExtracted ??
    ((engineStats?.channelsDiscovered || 0) +
      (engineStats?.excludedIndia || 0) +
      (engineStats?.excludedBangladesh || 0));
  const duplicatesCount =
    explicitStats?.duplicatesCount ?? Math.max(0, videosFound - channelsExtracted);
  const countryExcluded =
    explicitStats?.countryExcludedCount ??
    ((engineStats?.excludedIndia || 0) + (engineStats?.excludedBangladesh || 0));
  const uniqueCreators = explicitStats?.uniqueCreators ?? engineStats?.channelsDiscovered ?? 0;
  const qualifiedLeads = explicitStats?.qualifiedLeads ?? engineStats?.qualifiedLeads ?? 0;
  const emailsFound =
    explicitStats?.emailsFound ??
    creators.filter((c) => c.publicBusinessEmail && c.publicBusinessEmail.trim() !== '').length;

  // Pointer drag event handlers
  const handlePointerDown = (e: React.PointerEvent) => {
    if (!hudRef.current) return;
    const rect = hudRef.current.getBoundingClientRect();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initX: rect.left,
      initY: rect.top,
    };
    setIsDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging) return;
    const deltaX = e.clientX - dragRef.current.startX;
    const deltaY = e.clientY - dragRef.current.startY;
    const nextX = Math.max(12, Math.min(window.innerWidth - 540, dragRef.current.initX + deltaX));
    const nextY = Math.max(12, Math.min(window.innerHeight - 340, dragRef.current.initY + deltaY));
    setPosition({ x: nextX, y: nextY });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (isDragging) {
      setIsDragging(false);
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  // Pipeline stage coordinates for SVG paths & nodes
  const stageNodes: StageNode[] = [
    { key: 'search', label: 'SEARCH', x: 28, y: 64, icon: <Search className="w-3.5 h-3.5" /> },
    { key: 'video', label: 'VIDEO', x: 88, y: 64, icon: <Tv className="w-3.5 h-3.5" /> },
    { key: 'channel', label: 'CHANNEL', x: 148, y: 64, icon: <Users className="w-3.5 h-3.5" /> },
    { key: 'dedupe', label: 'DEDUPE', x: 208, y: 64, icon: <Copy className="w-3.5 h-3.5" /> },
    { key: 'country', label: 'COUNTRY', x: 268, y: 64, icon: <Globe className="w-3.5 h-3.5" /> },
    { key: 'verify', label: 'VERIFY', x: 328, y: 64, icon: <ShieldCheck className="w-3.5 h-3.5" /> },
    { key: 'email', label: 'EMAIL', x: 388, y: 64, icon: <Mail className="w-3.5 h-3.5" /> },
    { key: 'qualify', label: 'QUALIFY', x: 448, y: 64, icon: <Flame className="w-3.5 h-3.5" /> },
    { key: 'unique', label: 'UNIQUE', x: 494, y: 64, icon: <Database className="w-3.5 h-3.5" /> },
  ];

  if (!mounted) return null;

  const stylePosition: React.CSSProperties = {
    opacity,
    transform: opacity === 1 ? 'translateY(0) scale(1)' : 'translateY(-10px) scale(0.96)',
    transition: isDragging
      ? 'none'
      : 'opacity 600ms cubic-bezier(0.16, 1, 0.3, 1), transform 600ms cubic-bezier(0.16, 1, 0.3, 1)',
    top: position ? `${position.y}px` : '4.75rem',
    right: position ? 'auto' : '1.75rem',
    left: position ? `${position.x}px` : 'auto',
  };

  const activeIndex = stageNodes.findIndex((s) => s.key === activeStageKey);

  return (
    <aside
      ref={hudRef}
      style={stylePosition}
      aria-label="Live Scraping Glass HUD"
      className="fixed z-50 w-[530px] max-w-[calc(100vw-24px)] rounded-[26px] backdrop-blur-2xl bg-[#090b10]/75 border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.65),0_0_35px_rgba(209,255,0,0.06),inset_0_1px_0_rgba(255,255,255,0.12)] text-white font-sans select-none overflow-hidden"
    >
      {/* Top subtle light-sweep gleam */}
      <div className="absolute top-0 left-0 w-full h-[1.5px] bg-gradient-to-r from-transparent via-[#D1FF00]/40 to-transparent overflow-hidden">
        {isRunning && (
          <div className="w-1/3 h-full bg-gradient-to-r from-transparent via-white to-transparent animate-light-sweep" />
        )}
      </div>

      {/* Header bar / Drag handle */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="px-4 py-2.5 flex items-center justify-between border-b border-white/5 cursor-grab active:cursor-grabbing bg-white/[0.02]"
      >
        {/* Micro Status Beacon */}
        <div className="flex items-center gap-2">
          {isPaused ? (
            <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-amber-400">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              <span>PAUSED</span>
            </div>
          ) : isRunning ? (
            <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
              <span>LIVE HUD</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-zinc-400">
              <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />
              <span>STANDBY</span>
            </div>
          )}
          <span className="text-[10px] text-zinc-600 font-mono">·</span>
          <span className="text-[10px] font-mono text-zinc-400 uppercase tracking-wider">
            {activeWorker ? `W${activeWorker.workerId.replace(/[^0-9]/g, '').slice(-2) || '01'}` : 'SCRAPER'}
          </span>
        </div>

        {/* Center Minimal Telemetry */}
        <div className="flex-1 px-3 text-center min-w-0">
          <p className="font-mono text-[11px] font-bold text-zinc-200 truncate">
            {liveKeyword ? `"${liveKeyword}"` : 'Evaluating search batch...'}
          </p>
        </div>

        {/* Unique Count & Dismiss */}
        <div className="flex items-center gap-2.5">
          <span className="text-[10px] font-mono font-bold text-[#D1FF00]">
            {uniqueCreators} UNIQUE
          </span>
          <button
            onClick={() => {
              setIsDismissed(true);
              if (onClose) onClose();
            }}
            className="p-1 rounded-full text-zinc-500 hover:text-white hover:bg-white/10 transition-colors"
            title="Minimize HUD"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Visual Data Flow Canvas */}
      <div className="p-4 space-y-3 relative">
        {/* Worker Swarm Status Strip */}
        <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400 pb-1">
          <div className="flex items-center gap-2">
            <span className="text-zinc-500 uppercase text-[9px] font-bold tracking-wider">WORKERS:</span>
            <div className="flex items-center gap-1.5">
              {workers.length > 0 ? (
                workers.slice(0, 8).map((w, idx) => {
                  const isActive =
                    w.status === 'RUNNING' ||
                    (w.status as string) === 'BUSY' ||
                    (w.state && w.state !== 'IDLE' && w.state !== 'PAUSED');
                  const num = String(idx + 1).padStart(2, '0');
                  return (
                    <div
                      key={w.workerId}
                      className="flex items-center gap-1 bg-white/[0.04] px-1.5 py-0.5 rounded border border-white/5"
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isActive && isRunning
                            ? 'bg-emerald-400 animate-ping'
                            : isActive
                            ? 'bg-emerald-400'
                            : 'bg-zinc-600'
                        }`}
                      />
                      <span className="text-[9px] text-zinc-300">W{num}</span>
                    </div>
                  );
                })
              ) : (
                <span className="text-zinc-500 text-[10px]">No workers attached</span>
              )}
            </div>
          </div>
          <span className="text-zinc-500 text-[10px]">
            {videosFound} videos scanned
          </span>
        </div>

        {/* SVG Pipeline Visualization with Paths, Branching Conduits, and Nodes */}
        <div className="relative pt-4 pb-2">
          {/* SVG Canvas for Conduits & Flow Paths */}
          <svg
            viewBox="0 0 520 100"
            className="w-full h-auto overflow-visible"
            aria-hidden="true"
          >
            <defs>
              {/* Neon Glow Filters */}
              <filter id="hudNeonGlow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>

              {/* Main Conduit Linear Gradients */}
              <linearGradient id="mainConduitGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#06b6d4" stopOpacity="0.7" />
                <stop offset="45%" stopColor="#a3e635" stopOpacity="0.85" />
                <stop offset="100%" stopColor="#10b981" stopOpacity="0.9" />
              </linearGradient>

              {/* Duplicate Branch Gradient */}
              <linearGradient id="dupBranchGradient" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#71717a" stopOpacity="0.3" />
                <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.8" />
              </linearGradient>

              {/* Country Exclusion Branch Gradient */}
              <linearGradient id="exclBranchGradient" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#71717a" stopOpacity="0.3" />
                <stop offset="100%" stopColor="#c084fc" stopOpacity="0.8" />
              </linearGradient>
            </defs>

            {/* Base Background Path */}
            <path
              d="M 28,64 L 88,64 L 148,64 L 208,64 L 268,64 L 328,64 L 388,64 L 448,64 L 494,64"
              fill="none"
              stroke="rgba(255, 255, 255, 0.12)"
              strokeWidth="2.5"
              strokeLinecap="round"
            />

            {/* Active Flowing Path with Animated Stroke Dashoffset */}
            {isRunning && (
              <path
                d="M 28,64 L 88,64 L 148,64 L 208,64 L 268,64 L 328,64 L 388,64 L 448,64 L 494,64"
                fill="none"
                stroke="url(#mainConduitGradient)"
                strokeWidth="2.5"
                strokeDasharray="8 6"
                strokeLinecap="round"
                className="animate-pipeline-flow"
              />
            )}

            {/* Branch 1: Dedupe Gate Sideways Branch to DUPLICATES (starts at x=208, y=64 -> x=238, y=24) */}
            <path
              d="M 208,64 C 208,44 220,24 242,24"
              fill="none"
              stroke={duplicatesCount > 0 ? 'url(#dupBranchGradient)' : 'rgba(255, 255, 255, 0.08)'}
              strokeWidth="1.8"
              strokeDasharray={duplicatesCount > 0 && isRunning ? '4 3' : 'none'}
              strokeLinecap="round"
              className={duplicatesCount > 0 && isRunning ? 'animate-pipeline-flow' : ''}
            />

            {/* Branch 2: Country Gate Sideways Branch to EXCLUDED (starts at x=268, y=64 -> x=298, y=24) */}
            <path
              d="M 268,64 C 268,44 280,24 302,24"
              fill="none"
              stroke={countryExcluded > 0 ? 'url(#exclBranchGradient)' : 'rgba(255, 255, 255, 0.08)'}
              strokeWidth="1.8"
              strokeDasharray={countryExcluded > 0 && isRunning ? '4 3' : 'none'}
              strokeLinecap="round"
              className={countryExcluded > 0 && isRunning ? 'animate-pipeline-flow' : ''}
            />

            {/* Animated Flowing SVG Particles (Only while running) */}
            {isRunning && (
              <g>
                <circle cx="58" cy="64" r="2.5" fill="#a3e635" filter="url(#hudNeonGlow)">
                  <animate attributeName="opacity" values="0.2;1;0.2" dur="1.2s" repeatCount="indefinite" />
                </circle>
                <circle cx="118" cy="64" r="2.5" fill="#06b6d4" filter="url(#hudNeonGlow)">
                  <animate attributeName="opacity" values="0.2;1;0.2" dur="1.2s" begin="0.3s" repeatCount="indefinite" />
                </circle>
                <circle cx="178" cy="64" r="2.5" fill="#a3e635" filter="url(#hudNeonGlow)">
                  <animate attributeName="opacity" values="0.2;1;0.2" dur="1.2s" begin="0.6s" repeatCount="indefinite" />
                </circle>
                <circle cx="298" cy="64" r="2.5" fill="#10b981" filter="url(#hudNeonGlow)">
                  <animate attributeName="opacity" values="0.2;1;0.2" dur="1.2s" begin="0.9s" repeatCount="indefinite" />
                </circle>
                <circle cx="358" cy="64" r="2.5" fill="#a3e635" filter="url(#hudNeonGlow)">
                  <animate attributeName="opacity" values="0.2;1;0.2" dur="1.2s" begin="0.4s" repeatCount="indefinite" />
                </circle>
                <circle cx="418" cy="64" r="2.5" fill="#10b981" filter="url(#hudNeonGlow)">
                  <animate attributeName="opacity" values="0.2;1;0.2" dur="1.2s" begin="0.7s" repeatCount="indefinite" />
                </circle>

                {/* Particle branching toward duplicates */}
                {duplicatesCount > 0 && (
                  <circle cx="225" cy="38" r="2" fill="#f43f5e">
                    <animate attributeName="opacity" values="0;1;0" dur="1.4s" repeatCount="indefinite" />
                  </circle>
                )}

                {/* Particle branching toward exclusions */}
                {countryExcluded > 0 && (
                  <circle cx="285" cy="38" r="2" fill="#c084fc">
                    <animate attributeName="opacity" values="0;1;0" dur="1.4s" repeatCount="indefinite" />
                  </circle>
                )}
              </g>
            )}
          </svg>

          {/* Branch Target Labels above the SVG lines */}
          <div className="absolute top-0 left-[46.5%] -translate-x-1/2">
            <span className="text-[9px] font-mono text-zinc-400 bg-white/[0.04] px-1.5 py-0.5 rounded border border-white/5 flex items-center gap-1">
              <span className="w-1 h-1 rounded-full bg-rose-400" />
              <span>DUP: {duplicatesCount}</span>
            </span>
          </div>

          <div className="absolute top-0 left-[58%] -translate-x-1/2">
            <span className="text-[9px] font-mono text-zinc-400 bg-white/[0.04] px-1.5 py-0.5 rounded border border-white/5 flex items-center gap-1">
              <span className="w-1 h-1 rounded-full bg-purple-400" />
              <span>EXCL: {countryExcluded}</span>
            </span>
          </div>

          {/* DOM Overlay of Interactive Stage Icons placed exactly at SVG node coordinates */}
          <div className="absolute inset-0 pt-4 flex items-center justify-between px-1 pointer-events-none">
            {stageNodes.map((stage, idx) => {
              const isActive = stage.key === activeStageKey && isRunning;
              const isPast = activeIndex >= idx && isRunning;
              const isUnique = stage.key === 'unique';

              let nodeClass = 'bg-[#0e1117] border-white/10 text-zinc-500';
              if (isUnique && uniqueCreators > 0) {
                nodeClass =
                  'bg-emerald-950/40 border-[#D1FF00]/50 text-[#D1FF00] shadow-[0_0_12px_rgba(209,255,0,0.25)]';
              } else if (isActive) {
                nodeClass =
                  'bg-lime-950/50 border-[#D1FF00] text-[#D1FF00] scale-110 shadow-[0_0_16px_rgba(209,255,0,0.4)]';
              } else if (isPast) {
                nodeClass = 'bg-cyan-950/30 border-cyan-500/40 text-cyan-300';
              }

              return (
                <div key={stage.key} className="flex flex-col items-center gap-1 z-10 pointer-events-auto">
                  <div
                    className={`w-7 h-7 rounded-xl border flex items-center justify-center transition-all duration-300 ${nodeClass}`}
                    title={stage.label}
                  >
                    {stage.icon}
                  </div>
                  <span
                    className={`text-[8px] font-mono tracking-wider transition-colors ${
                      isActive
                        ? 'text-[#D1FF00] font-bold'
                        : isPast
                        ? 'text-zinc-300'
                        : 'text-zinc-600'
                    }`}
                  >
                    {stage.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Bottom Destination Cluster: Unique Creator Pool */}
        <div className="pt-2 border-t border-white/5 flex items-center justify-between text-xs">
          {/* Creator Node Cluster Visual */}
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono text-zinc-500 uppercase tracking-wider">
              CREATOR POOL:
            </span>
            <div className="flex items-center -space-x-1">
              {[...Array(Math.min(9, Math.max(3, uniqueCreators)))].map((_, i) => (
                <div
                  key={i}
                  className={`w-2.5 h-2.5 rounded-full border border-black/40 transition-all ${
                    isRunning
                      ? 'bg-[#D1FF00] shadow-[0_0_6px_#D1FF00] animate-pulse'
                      : uniqueCreators > 0
                      ? 'bg-emerald-400'
                      : 'bg-zinc-700'
                  }`}
                  style={{ animationDelay: `${i * 120}ms` }}
                />
              ))}
            </div>
            <span className="font-mono text-[11px] font-bold text-white">
              {uniqueCreators.toLocaleString()}
            </span>
          </div>

          {/* Quality Metadata */}
          <div className="flex items-center gap-3 text-[10px] font-mono text-zinc-400">
            <span>
              Emails: <strong className="text-emerald-400">{emailsFound}</strong>
            </span>
            <span>·</span>
            <span>
              Qualified: <strong className="text-[#D1FF00]">{qualifiedLeads}</strong>
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
};
