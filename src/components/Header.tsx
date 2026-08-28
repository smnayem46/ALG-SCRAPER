import React from 'react';
import { Youtube, Sparkles, RefreshCw, Layers, Activity, FileText, RotateCcw, Globe } from 'lucide-react';

interface HeaderProps {
  totalScraped: number;
  finalCount: number;
  uniqueChannelsCount: number;
  activeTab: 'discovery' | 'workspace' | 'csvOpener' | 'dashboard';
  onSelectTab: (tab: 'discovery' | 'workspace' | 'csvOpener' | 'dashboard') => void;
  onReset: () => void;
  onLoadSample: () => void;
  hasSavedSession?: boolean;
  onRestoreSession?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  totalScraped,
  finalCount,
  uniqueChannelsCount,
  activeTab,
  onSelectTab,
  onReset,
  onLoadSample,
  hasSavedSession,
  onRestoreSession,
}) => {
  return (
    <header className="bg-[#0A0A0A] border-b border-white/10 text-white sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          
          {/* Logo & Navigation Tabs */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <button
              onClick={() => onSelectTab('discovery')}
              className="flex items-center space-x-3.5 group cursor-pointer text-left focus:outline-none"
              title="Click to view discovery engine"
            >
              <div className="p-2 bg-white text-black font-black rounded-sm shadow-md flex items-center justify-center group-hover:bg-[#D1FF00] transition-colors">
                <Youtube className="w-5 h-5 fill-current" />
              </div>
              <div>
                <span className="text-[9px] uppercase tracking-[0.4em] text-white/40 block font-mono group-hover:text-white/70 transition-colors">
                  Extraction & Discovery Engine
                </span>
                <div className="flex items-center space-x-2">
                  <h1 className="text-xl sm:text-2xl font-black italic uppercase tracking-tighter text-white group-hover:text-[#D1FF00] transition-colors">
                    YT.DISCOVERY // V2.0
                  </h1>
                </div>
              </div>
            </button>

            {/* Navigation Tab Pills */}
            <div className="flex items-center space-x-1.5 bg-[#111] p-1 border border-white/10 rounded-sm font-mono text-xs overflow-x-auto">
              <button
                onClick={() => onSelectTab('discovery')}
                className={`px-3 py-1.5 font-bold uppercase tracking-wider rounded-xs transition-all flex items-center space-x-1.5 ${
                  activeTab === 'discovery'
                    ? 'bg-[#D1FF00] text-black font-extrabold shadow-sm'
                    : 'text-white/60 hover:text-white hover:bg-white/5'
                }`}
              >
                <Globe className="w-3.5 h-3.5 animate-pulse text-current" />
                <span>Discovery Engine</span>
              </button>

              <button
                onClick={() => onSelectTab('workspace')}
                className={`px-3 py-1.5 font-bold uppercase tracking-wider rounded-xs transition-all flex items-center space-x-1.5 ${
                  activeTab === 'workspace'
                    ? 'bg-[#D1FF00] text-black font-extrabold shadow-sm'
                    : 'text-white/60 hover:text-white hover:bg-white/5'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Lead Workspace</span>
              </button>

              <button
                onClick={() => onSelectTab('csvOpener')}
                className={`px-3 py-1.5 font-bold uppercase tracking-wider rounded-xs transition-all flex items-center space-x-1.5 ${
                  activeTab === 'csvOpener'
                    ? 'bg-[#D1FF00] text-black font-extrabold shadow-sm'
                    : 'text-white/60 hover:text-white hover:bg-white/5'
                }`}
              >
                <FileText className="w-3.5 h-3.5 text-current" />
                <span>CSV Tab Opener</span>
              </button>

              <button
                onClick={() => onSelectTab('dashboard')}
                className={`px-3 py-1.5 font-bold uppercase tracking-wider rounded-xs transition-all flex items-center space-x-1.5 ${
                  activeTab === 'dashboard'
                    ? 'bg-[#D1FF00] text-black font-extrabold shadow-sm'
                    : 'text-white/60 hover:text-white hover:bg-white/5'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>Tracking Dashboard</span>
              </button>
            </div>
          </div>

          {/* Top Quick Stats & Global Actions */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="bg-[#111] px-3 py-1 rounded-sm border border-white/10 text-xs">
              <span className="text-[9px] uppercase tracking-widest text-white/40 block font-mono">Ready Set</span>
              <span className="font-mono text-xs font-bold text-[#D1FF00]">{finalCount} VIDEOS</span>
            </div>

            <div className="bg-[#111] px-3 py-1 rounded-sm border border-white/10 text-xs">
              <span className="text-[9px] uppercase tracking-widest text-white/40 block font-mono">Unique Channels</span>
              <span className="font-mono text-xs font-bold text-white">{uniqueChannelsCount} CHANNELS</span>
            </div>

            {hasSavedSession && onRestoreSession && (
              <button
                onClick={onRestoreSession}
                className="px-3 py-1.5 text-xs font-extrabold uppercase tracking-wider text-black bg-[#D1FF00] hover:bg-white transition-colors rounded-sm flex items-center space-x-1.5 shadow-[0_0_12px_rgba(209,255,0,0.35)]"
                title="Restore previous saved work session"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restore Work</span>
              </button>
            )}

            <button
              onClick={onLoadSample}
              className="px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-white bg-white/10 hover:bg-white hover:text-black border border-white/20 transition-colors rounded-sm flex items-center space-x-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#D1FF00]" />
              <span>Load Sample</span>
            </button>

            <button
              onClick={onReset}
              className="p-1.5 text-white/60 hover:text-white bg-[#111] hover:bg-white/10 border border-white/10 rounded-sm transition-colors"
              title="Reset All Data"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

        </div>
      </div>
    </header>
  );
};

