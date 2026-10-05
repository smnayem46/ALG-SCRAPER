import React, { useState } from 'react';
import { ExternalLink, Play, Copy, Check, AlertCircle, Settings2, Sparkles, Layers } from 'lucide-react';
import { YouTubeVideo, TabOpenerConfig } from '../types';

interface TabOpenerBarProps {
  selectedVideos: YouTubeVideo[];
  allFilteredVideos: YouTubeVideo[];
  onToggleSelectAll: () => void;
  isAllSelected: boolean;
  onSelectCount?: (count: number) => void;
}

export const TabOpenerBar: React.FC<TabOpenerBarProps> = ({
  selectedVideos,
  allFilteredVideos,
  onToggleSelectAll,
  isAllSelected,
  onSelectCount,
}) => {
  const [config, setConfig] = useState<TabOpenerConfig>({
    batchSize: 20,
    delayMs: 600,
    autoOpenNext: false,
  });

  const [openedIds, setOpenedIds] = useState<Set<string>>(new Set());
  const [isOpening, setIsOpening] = useState(false);
  const [currentProgress, setCurrentProgress] = useState(0);
  const [copiedLinks, setCopiedLinks] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [popupBlockedAlert, setPopupBlockedAlert] = useState(false);

  const activeVideos = selectedVideos.length > 0 ? selectedVideos : allFilteredVideos;

  // Open a list of videos in browser tabs (entire selected list launched immediately without waiting)
  const handleOpenBatch = (videosToOpen: YouTubeVideo[]) => {
    if (videosToOpen.length === 0) return;

    setIsOpening(true);
    setPopupBlockedAlert(false);
    let countOpened = 0;

    for (let i = 0; i < videosToOpen.length; i++) {
      const video = videosToOpen[i];
      try {
        const newWin = window.open(video.url, '_blank', 'noopener,noreferrer');
        if (!newWin || newWin.closed || typeof newWin.closed === 'undefined') {
          // Popup blocker triggered
          setPopupBlockedAlert(true);
        }

        setOpenedIds((prev) => new Set(prev).add(video.id));
        countOpened++;
      } catch (err) {
        console.error('Error opening tab:', err);
        setPopupBlockedAlert(true);
      }
    }

    setCurrentProgress(countOpened);
    setIsOpening(false);
  };

  // Launch all selected videos immediately (user selected count is launch count, not batch size)
  const handleOpenSelectedOrBatch = () => {
    if (selectedVideos.length > 0) {
      // Open all selected videos immediately
      const unopened = selectedVideos.filter((v) => !openedIds.has(v.id));
      const toOpen = unopened.length > 0 ? unopened : selectedVideos;
      handleOpenBatch(toOpen);
    } else {
      // If no specific selection, launch selected preset count from active list
      const unopened = allFilteredVideos.filter((v) => !openedIds.has(v.id));
      const toOpen = unopened.slice(0, config.batchSize);
      handleOpenBatch(toOpen);
    }
  };

  // Quick preset count selector (5, 10, 20, 30, 50)
  const handlePresetSelect = (count: number) => {
    setConfig((prev) => ({ ...prev, batchSize: count }));
    if (onSelectCount) {
      onSelectCount(count);
    }
  };

  // Open all active videos
  const handleOpenAllActive = () => {
    handleOpenBatch(activeVideos);
  };

  // Copy selected video URLs to clipboard
  const handleCopyLinks = () => {
    const urls = activeVideos.map((v) => v.url).join('\n');
    navigator.clipboard.writeText(urls);
    setCopiedLinks(true);
    setTimeout(() => setCopiedLinks(false), 2000);
  };

  // Test single popup
  const handleTestPopup = () => {
    const testWin = window.open('https://www.youtube.com', '_blank');
    if (!testWin || testWin.closed) {
      setPopupBlockedAlert(true);
    } else {
      setPopupBlockedAlert(false);
    }
  };

  const openedCount = activeVideos.filter((v) => openedIds.has(v.id)).length;

  return (
    <div className="bg-[#0A0A0A] border border-white/10 rounded-sm p-4 mb-6 shadow-2xl text-white space-y-3 font-mono">
      
      {/* Top Controls Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        
        {/* Selection Status & Opener Info */}
        <div className="flex items-center space-x-3">
          <button
            onClick={onToggleSelectAll}
            className="px-3 py-1.5 bg-[#111] hover:bg-white/10 border border-white/10 text-white text-xs font-bold uppercase tracking-wider rounded-sm transition-colors flex items-center space-x-2"
          >
            <input
              type="checkbox"
              checked={isAllSelected}
              onChange={() => {}} // handled by button click
              className="rounded-sm accent-[#D1FF00] cursor-pointer pointer-events-none"
            />
            <span>{isAllSelected ? 'Deselect All' : 'Select All'} ({allFilteredVideos.length})</span>
          </button>

          <div className="text-xs text-white/60 uppercase tracking-wider">
            <span className="font-bold text-[#D1FF00]">{activeVideos.length}</span> TARGET BATCH
            {openedCount > 0 && (
              <span className="ml-2 text-[#D1FF00] font-bold">
                ({openedCount} / {activeVideos.length} OPENED)
              </span>
            )}
          </div>

          {/* Preset Count Quick Selectors (5, 10, 20, 30, 50) */}
          <div className="flex items-center space-x-1">
            <span className="text-[10px] text-white/50 uppercase font-bold mr-1">Launch:</span>
            {[5, 10, 20, 30, 50].map((num) => (
              <button
                key={num}
                type="button"
                onClick={() => handlePresetSelect(num)}
                className={`px-2 py-1 text-[11px] font-extrabold uppercase rounded-2xs transition-colors border ${
                  (selectedVideos.length > 0 ? selectedVideos.length === num : config.batchSize === num)
                    ? 'bg-[#D1FF00] text-black border-[#D1FF00]'
                    : 'bg-[#111] text-white/70 hover:text-white border-white/20'
                }`}
                title={`Select ${num} tabs to launch immediately`}
              >
                {num}
              </button>
            ))}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          
          <button
            onClick={handleOpenSelectedOrBatch}
            disabled={isOpening || activeVideos.length === 0}
            className="px-4 py-2 bg-[#D1FF00] hover:bg-white disabled:opacity-50 text-black font-extrabold uppercase tracking-wider text-xs rounded-sm transition-all flex items-center space-x-1.5 shadow-[0_0_10px_rgba(209,255,0,0.3)]"
            title={
              selectedVideos.length > 0
                ? `Launch all ${selectedVideos.length} selected tabs immediately`
                : `Launch next ${Math.min(config.batchSize, allFilteredVideos.length - openedCount)} tabs immediately`
            }
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>
              {selectedVideos.length > 0
                ? `Open All Selected (${selectedVideos.length} Tabs)`
                : `Open Next (${Math.min(config.batchSize, allFilteredVideos.length - openedCount)} Tabs)`}
            </span>
          </button>

          <button
            onClick={handleOpenAllActive}
            disabled={isOpening || activeVideos.length === 0}
            className="px-3.5 py-2 bg-white hover:bg-[#D1FF00] text-black font-bold uppercase tracking-wider text-xs rounded-sm transition-colors flex items-center space-x-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open All ({activeVideos.length})</span>
          </button>

          <button
            onClick={handleCopyLinks}
            className="px-3 py-2 bg-[#111] hover:bg-white/10 border border-white/10 text-white font-bold uppercase tracking-wider text-xs rounded-sm transition-colors flex items-center space-x-1.5"
            title="Copy URLs to Clipboard"
          >
            {copiedLinks ? <Check className="w-3.5 h-3.5 text-[#D1FF00]" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedLinks ? 'Copied!' : 'Copy URLs'}</span>
          </button>

          <button
            onClick={() => setShowSettings(!showSettings)}
            className="p-2 bg-[#111] hover:bg-white/10 border border-white/10 text-white/60 hover:text-white rounded-sm transition-colors"
            title="Batch Opener Settings"
          >
            <Settings2 className="w-4 h-4" />
          </button>
        </div>

      </div>

      {/* Settings Expandable Panel */}
      {showSettings && (
        <div className="p-3 bg-black border border-white/10 rounded-sm text-xs grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="text-[10px] uppercase text-white/40 block mb-1">Launch Count (Tabs / Click)</label>
            <select
              value={config.batchSize}
              onChange={(e) => setConfig((p) => ({ ...p, batchSize: Number(e.target.value) }))}
              className="w-full bg-[#111] border border-white/10 rounded-sm px-2 py-1 text-xs font-mono text-white"
            >
              <option value={5}>5 Tabs</option>
              <option value={10}>10 Tabs</option>
              <option value={20}>20 Tabs [Recommended]</option>
              <option value={30}>30 Tabs</option>
              <option value={50}>50 Tabs</option>
              <option value={100}>100 Tabs (Max Launch)</option>
            </select>
          </div>

          <div>
            <label className="text-[10px] uppercase text-white/40 block mb-1">Delay Between Tabs</label>
            <select
              value={config.delayMs}
              onChange={(e) => setConfig((p) => ({ ...p, delayMs: Number(e.target.value) }))}
              className="w-full bg-[#111] border border-white/10 rounded-sm px-2 py-1 text-xs font-mono text-white"
            >
              <option value={300}>300 ms (Fast)</option>
              <option value={600}>600 ms [Recommended]</option>
              <option value={1000}>1000 ms (1 sec)</option>
              <option value={1500}>1500 ms (1.5 sec)</option>
            </select>
          </div>

          <div className="flex items-end">
            <button
              onClick={handleTestPopup}
              className="w-full py-1.5 px-2 bg-[#111] hover:bg-white/10 border border-white/10 text-white rounded-sm font-bold text-xs uppercase tracking-wider flex items-center justify-center space-x-1"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#D1FF00]" />
              <span>Test Popup Allowance</span>
            </button>
          </div>
        </div>
      )}

      {/* Popup Blocker Warning Notice */}
      {popupBlockedAlert && (
        <div className="p-3 bg-amber-950/80 border border-amber-700 rounded-sm text-xs text-amber-200 flex items-start justify-between gap-3 font-mono">
          <div className="flex items-start space-x-2">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold uppercase tracking-wider">Browser Pop-up Blocker Active!</p>
              <p className="text-[11px] text-amber-300/80 mt-0.5">
                Your browser blocked opening multiple tabs at once. Select <strong>"Always allow pop-ups from this site"</strong> in your address bar.
              </p>
            </div>
          </div>
          <button
            onClick={() => setPopupBlockedAlert(false)}
            className="text-xs text-amber-400 hover:underline shrink-0 uppercase"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Progress Bar when Opening Tabs */}
      {isOpening && (
        <div className="space-y-1 pt-1 font-mono">
          <div className="flex items-center justify-between text-[11px] text-white/50 uppercase">
            <span>Opening browser tabs in sequence...</span>
            <span className="text-[#D1FF00] font-bold">{currentProgress} OPENED</span>
          </div>
          <div className="h-1.5 bg-black rounded-sm overflow-hidden border border-white/10">
            <div
              className="h-full bg-[#D1FF00] transition-all duration-300"
              style={{
                width: `${(currentProgress / activeVideos.length) * 100}%`,
              }}
            />
          </div>
        </div>
      )}

    </div>
  );
};
