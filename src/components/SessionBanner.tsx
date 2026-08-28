import React from 'react';
import { RotateCcw, Sparkles, PlusCircle, CheckCircle2, Save, Trash2, Clock, Layers, History } from 'lucide-react';
import { YouTubeVideo, FilterConfig, ActivityLogItem } from '../types';

export interface SavedSessionData {
  videos: YouTubeVideo[];
  filterConfig: FilterConfig;
  activityLogs: ActivityLogItem[];
  savedAt: string;
}

interface SessionBannerProps {
  currentVideoCount: number;
  savedSession: SavedSessionData | null;
  onRestoreSession: () => void;
  onStartFresh: () => void;
  onLoadSample: () => void;
  onClearSavedSession: () => void;
  onOpenHistoryModal?: () => void;
  rememberedChannelsCount?: number;
}

export const SessionBanner: React.FC<SessionBannerProps> = ({
  currentVideoCount,
  savedSession,
  onRestoreSession,
  onStartFresh,
  onLoadSample,
  onClearSavedSession,
  onOpenHistoryModal,
  rememberedChannelsCount = 0,
}) => {
  if (!savedSession && currentVideoCount > 0) {
    return null;
  }

  const savedDate = savedSession ? new Date(savedSession.savedAt) : null;
  const formattedTime = savedDate
    ? `${savedDate.toLocaleDateString()} at ${savedDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    : '';

  // Case 1: Newly Loaded Fresh Workspace with a Saved Session Available to Restore
  if (currentVideoCount === 0) {
    return (
      <div className="bg-[#0F0F0F] border border-[#D1FF00]/40 rounded-xs p-4 mb-6 text-white font-mono shadow-2xl space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-3">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-[#D1FF00]/10 border border-[#D1FF00]/30 rounded-xs text-[#D1FF00] shrink-0">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-xs font-bold text-[#D1FF00] uppercase tracking-wider bg-[#D1FF00]/10 px-2 py-0.5 rounded-2xs border border-[#D1FF00]/20">
                  Newly Loaded Workspace
                </span>
                {savedSession && (
                  <span className="text-[10px] text-white/50 flex items-center space-x-1">
                    <Clock className="w-3 h-3 text-white/40" />
                    <span>Saved session found ({formattedTime})</span>
                  </span>
                )}
              </div>
              <h3 className="text-sm font-bold text-white uppercase tracking-wider mt-1">
                {savedSession
                  ? `Restore Previous Session (${savedSession.videos.length} Videos Saved)`
                  : 'Fresh Workspace Ready — Start Scraping or Load Sample'}
              </h3>
            </div>
          </div>

          {/* Quick Session Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {savedSession && (
              <button
                onClick={onRestoreSession}
                className="px-4 py-2 bg-[#D1FF00] hover:bg-white text-black font-extrabold uppercase tracking-wider text-xs rounded-xs shadow-[0_0_12px_rgba(209,255,0,0.35)] transition-all flex items-center space-x-1.5"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Restore Previous Work ({savedSession.videos.length} Videos)</span>
              </button>
            )}

            <button
              onClick={onLoadSample}
              className="px-3.5 py-2 bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold uppercase tracking-wider text-xs rounded-xs transition-colors flex items-center space-x-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#D1FF00]" />
              <span>Load Sample Demo Data</span>
            </button>

            {savedSession && (
              <button
                onClick={onClearSavedSession}
                className="p-2 bg-red-950/40 hover:bg-red-900/60 border border-red-800/50 text-red-300 text-xs rounded-xs transition-colors"
                title="Discard saved session backup"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <p className="text-xs text-white/60 leading-relaxed">
          {savedSession
            ? `You have previously saved work from ${formattedTime} containing ${savedSession.videos.length} extracted creators/videos. Click "Restore Previous Work" to resume exactly where you left off.`
            : 'Your workspace is newly loaded and clean. Scrape new YouTube links, paste URLs, or import CSV sheets to start building your outreach list.'}
        </p>
      </div>
    );
  }

  // Case 2: Active Working Session Indicator (Auto-Saved)
  return (
    <div className="bg-[#111] border border-white/10 rounded-xs px-4 py-2.5 mb-6 text-white font-mono text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <CheckCircle2 className="w-4 h-4 text-[#D1FF00] shrink-0" />
        <span className="text-white/80">
          Working Session Auto-Saved ({currentVideoCount} Videos in Workspace)
        </span>
        {formattedTime && (
          <span className="text-white/40 hidden md:inline">
            • Last backup: {formattedTime}
          </span>
        )}
        {onOpenHistoryModal && (
          <button
            onClick={onOpenHistoryModal}
            className="px-2 py-0.5 bg-[#D1FF00]/10 hover:bg-[#D1FF00]/20 border border-[#D1FF00]/30 text-[#D1FF00] text-[10px] font-bold rounded-2xs flex items-center space-x-1 transition-colors"
          >
            <History className="w-3 h-3" />
            <span>Memory: {rememberedChannelsCount} Channels Stored</span>
          </button>
        )}
      </div>

      <div className="flex items-center space-x-2 shrink-0">
        <button
          onClick={onStartFresh}
          className="px-2.5 py-1 bg-black hover:bg-red-950/40 text-white/70 hover:text-red-300 border border-white/20 hover:border-red-800 text-[11px] font-bold uppercase rounded-2xs transition-colors flex items-center space-x-1"
        >
          <PlusCircle className="w-3 h-3" />
          <span>New Fresh Workspace</span>
        </button>

        {savedSession && (
          <button
            onClick={onRestoreSession}
            className="px-2.5 py-1 bg-[#222] hover:bg-[#D1FF00] hover:text-black border border-white/20 text-white text-[11px] font-bold uppercase rounded-2xs transition-colors flex items-center space-x-1"
            title="Restore saved session backup"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Restore Backup</span>
          </button>
        )}
      </div>
    </div>
  );
};
