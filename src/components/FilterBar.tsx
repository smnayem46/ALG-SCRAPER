import React from 'react';
import { Calendar, ShieldAlert, Users, TrendingUp, Search, SlidersHorizontal, Check, RefreshCw, Info, Globe, History } from 'lucide-react';
import { FilterConfig, ViewTierId } from '../types';
import { VIEW_TIERS, getDefaultDateRange } from '../utils/youtubeParser';

interface FilterBarProps {
  config: FilterConfig;
  onChangeConfig: (updater: (prev: FilterConfig) => FilterConfig) => void;
  onResetFilters: () => void;
  filteredCount: number;
  totalScraped: number;
  onOpenHistoryModal?: () => void;
  rememberedChannelsCount?: number;
}

import { ALL_NICHE_NAMES } from '../constants/niches';

export const FilterBar: React.FC<FilterBarProps> = ({
  config,
  onChangeConfig,
  onResetFilters,
  filteredCount,
  totalScraped,
  onOpenHistoryModal,
  rememberedChannelsCount = 0,
}) => {
  const { startDate: defaultStart, endDate: defaultEnd } = getDefaultDateRange();

  const handlePresetChange = (preset: FilterConfig['presetRange']) => {
    onChangeConfig((prev) => {
      const refDate = new Date('2026-08-09');
      let start = new Date('2026-08-09');

      if (preset === '2months') {
        start.setMonth(start.getMonth() - 2);
      } else if (preset === '1month') {
        start.setMonth(start.getMonth() - 1);
      } else if (preset === '3months') {
        start.setMonth(start.getMonth() - 3);
      } else if (preset === '6months') {
        start.setMonth(start.getMonth() - 6);
      } else if (preset === '1year') {
        start.setFullYear(start.getFullYear() - 1);
      } else if (preset === 'all') {
        start = new Date('2010-01-01');
      }

      return {
        ...prev,
        presetRange: preset,
        startDate: start.toISOString().split('T')[0],
        endDate: refDate.toISOString().split('T')[0],
      };
    });
  };

  const toggleTier = (tierId: ViewTierId) => {
    onChangeConfig((prev) => {
      const exists = prev.selectedTiers.includes(tierId);
      const newTiers = exists
        ? prev.selectedTiers.filter((t) => t !== tierId)
        : [...prev.selectedTiers, tierId];
      return { ...prev, selectedTiers: newTiers };
    });
  };

  return (
    <div className="bg-[#0A0A0A] border border-white/10 rounded-sm p-5 mb-6 text-white shadow-2xl space-y-5">
      
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-center space-x-2">
          <SlidersHorizontal className="w-5 h-5 text-[#D1FF00]" />
          <h2 className="text-sm font-mono font-bold uppercase tracking-wider text-white">
            Strict Filter Controls
          </h2>
          <span className="text-[10px] font-mono px-2.5 py-0.5 bg-[#111] border border-white/10 text-[#D1FF00] rounded-sm font-bold uppercase tracking-widest">
            {filteredCount} / {totalScraped} VIDEOS
          </span>
        </div>

        <button
          onClick={onResetFilters}
          className="text-xs font-mono uppercase tracking-wider text-white/50 hover:text-white flex items-center space-x-1 transition-colors self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Reset Filters</span>
        </button>
      </div>

      {/* Row 1: Core Target Filters (Date Range, English Only, Exclude Live, Unique Channel, Remember Past Scrapes) */}
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
        
        {/* 1. Date Range Filter (Default: 2 Months Ago to Current Date) */}
        <div className="bg-[#111] border border-white/10 rounded-sm p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-mono font-bold uppercase tracking-wider text-white flex items-center space-x-1.5">
              <Calendar className="w-4 h-4 text-[#D1FF00]" />
              <span>Date Filter (Target: 2 Months)</span>
            </label>
            <span className="text-[10px] font-mono bg-[#D1FF00]/10 text-[#D1FF00] border border-[#D1FF00]/30 px-1.5 py-0.5 rounded-sm font-bold uppercase">
              2 Mos Active
            </span>
          </div>

          <div className="grid grid-cols-6 gap-1">
            {[
              { id: '1month', label: '1 Mo' },
              { id: '2months', label: '2 Mos' },
              { id: '3months', label: '3 Mos' },
              { id: '6months', label: '6 Mos' },
              { id: '1year', label: '1 Yr' },
              { id: 'all', label: 'All Time' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handlePresetChange(p.id as any)}
                className={`py-1 px-1 text-[9px] font-mono font-bold uppercase tracking-wider rounded-sm transition-colors text-center truncate ${
                  config.presetRange === p.id
                    ? 'bg-[#D1FF00] text-black font-extrabold'
                    : 'bg-black text-white/60 hover:bg-white/10 hover:text-white border border-white/5'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="text-[10px] font-mono text-white/40 block mb-0.5 uppercase">From Date</span>
              <input
                type="date"
                value={config.startDate}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    presetRange: 'custom',
                    startDate: e.target.value,
                  }))
                }
                className="w-full bg-black border border-white/10 rounded-sm px-2 py-1 text-xs font-mono text-white outline-none focus:border-[#D1FF00]"
              />
            </div>
            <div>
              <span className="text-[10px] font-mono text-white/40 block mb-0.5 uppercase">To Date</span>
              <input
                type="date"
                value={config.endDate}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    presetRange: 'custom',
                    endDate: e.target.value,
                  }))
                }
                className="w-full bg-black border border-white/10 rounded-sm px-2 py-1 text-xs font-mono text-white outline-none focus:border-[#D1FF00]"
              />
            </div>
          </div>
        </div>

        {/* 2. English Language Only Toggle (Default: ON, Excludes BD & IN content) */}
        <div className="bg-[#111] border border-white/10 rounded-sm p-3.5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-mono font-bold uppercase tracking-wider text-white flex items-center space-x-1.5">
                <Globe className="w-4 h-4 text-[#D1FF00]" />
                <span>English Only (BD & IN Blocked)</span>
              </label>

              <button
                type="button"
                onClick={() =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    englishOnly: !prev.englishOnly,
                  }))
                }
                className={`relative inline-flex h-6 w-11 items-center rounded-sm transition-colors focus:outline-none border ${
                  config.englishOnly ? 'bg-[#D1FF00] border-[#D1FF00]' : 'bg-black border-white/20'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-sm transition-transform ${
                    config.englishOnly ? 'translate-x-6 bg-black' : 'translate-x-1 bg-white/40'
                  }`}
                />
              </button>
            </div>
            <p className="text-[11px] font-mono text-white/50 leading-relaxed">
              Excludes non-English scripts (Bengali, Hindi, etc.) and Bangladeshi/Indian regional content by default.
            </p>
          </div>

          <div className="mt-2 text-[10px] font-mono uppercase tracking-wider text-[#D1FF00] bg-[#D1FF00]/10 px-2 py-1 rounded-sm border border-[#D1FF00]/20 flex items-center gap-1">
            <Info className="w-3 h-3 text-[#D1FF00] shrink-0" />
            <span>{config.englishOnly ? 'English & Non-BD/IN Active' : 'All Languages Allowed'}</span>
          </div>
        </div>

        {/* 3. Exclude Live Streams Toggle */}
        <div className="bg-[#111] border border-white/10 rounded-sm p-3.5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-mono font-bold uppercase tracking-wider text-white flex items-center space-x-1.5">
                <ShieldAlert className="w-4 h-4 text-red-400" />
                <span>Exclude Live Streams</span>
              </label>
              
              <button
                type="button"
                onClick={() =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    excludeLiveStreams: !prev.excludeLiveStreams,
                  }))
                }
                className={`relative inline-flex h-6 w-11 items-center rounded-sm transition-colors focus:outline-none border ${
                  config.excludeLiveStreams ? 'bg-[#D1FF00] border-[#D1FF00]' : 'bg-black border-white/20'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-sm transition-transform ${
                    config.excludeLiveStreams ? 'translate-x-6 bg-black' : 'translate-x-1 bg-white/40'
                  }`}
                />
              </button>
            </div>
            <p className="text-[11px] font-mono text-white/50 leading-relaxed">
              Filters out live broadcasts, upcoming premieres, and stream archives.
            </p>
          </div>

          <div className="mt-2 text-[10px] font-mono uppercase tracking-wider text-[#D1FF00] bg-[#D1FF00]/10 px-2 py-1 rounded-sm border border-[#D1FF00]/20 flex items-center gap-1">
            <Info className="w-3 h-3 text-[#D1FF00] shrink-0" />
            <span>{config.excludeLiveStreams ? 'Live Streams Blocked' : 'Live Streams Allowed'}</span>
          </div>
        </div>

        {/* 3. Unique Channel Constraint ("it should not get the same video channel") */}
        <div className="bg-[#111] border border-white/10 rounded-sm p-3.5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-mono font-bold uppercase tracking-wider text-white flex items-center space-x-1.5">
                <Users className="w-4 h-4 text-white" />
                <span>No Duplicate Channels</span>
              </label>

              <button
                type="button"
                onClick={() =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    uniqueChannel: !prev.uniqueChannel,
                  }))
                }
                className={`relative inline-flex h-6 w-11 items-center rounded-sm transition-colors focus:outline-none border ${
                  config.uniqueChannel ? 'bg-[#D1FF00] border-[#D1FF00]' : 'bg-black border-white/20'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-sm transition-transform ${
                    config.uniqueChannel ? 'translate-x-6 bg-black' : 'translate-x-1 bg-white/40'
                  }`}
                />
              </button>
            </div>
            <p className="text-[11px] font-mono text-white/50 leading-relaxed">
              Enforces 1 video per channel so no single creator dominates.
            </p>
          </div>

          {config.uniqueChannel && (
            <div className="mt-2 text-xs">
              <span className="text-[10px] font-mono text-white/40 block mb-0.5 uppercase">Pick Strategy:</span>
              <select
                value={config.uniqueChannelStrategy}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    uniqueChannelStrategy: e.target.value as any,
                  }))
                }
                className="w-full bg-black border border-white/10 rounded-sm px-2 py-1 text-xs font-mono text-white outline-none focus:border-[#D1FF00]"
              >
                <option value="highest_views">Highest Views Video</option>
                <option value="newest">Most Recent Upload</option>
                <option value="oldest">Earliest Upload</option>
              </select>
            </div>
          )}
        </div>

        {/* 5. Remember & Exclude Previously Scraped Channels */}
        <div className="bg-[#111] border border-white/10 rounded-sm p-3.5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-mono font-bold uppercase tracking-wider text-white flex items-center space-x-1.5">
                <History className="w-4 h-4 text-[#D1FF00]" />
                <span>Remember Past Scrapes</span>
              </label>

              <button
                type="button"
                onClick={() =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    excludePreviouslyScraped: !prev.excludePreviouslyScraped,
                  }))
                }
                className={`relative inline-flex h-6 w-11 items-center rounded-sm transition-colors focus:outline-none border ${
                  config.excludePreviouslyScraped ? 'bg-[#D1FF00] border-[#D1FF00]' : 'bg-black border-white/20'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-sm transition-transform ${
                    config.excludePreviouslyScraped ? 'translate-x-6 bg-black' : 'translate-x-1 bg-white/40'
                  }`}
                />
              </button>
            </div>
            <p className="text-[11px] font-mono text-white/50 leading-relaxed">
              Remembers channels scraped in past sessions to prevent duplicate leads.
            </p>
          </div>

          <div className="mt-2 flex items-center justify-between pt-1 border-t border-white/5">
            <span className="text-[10px] font-mono text-[#D1FF00] font-bold">
              {rememberedChannelsCount} Stored
            </span>
            {onOpenHistoryModal && (
              <button
                type="button"
                onClick={onOpenHistoryModal}
                className="text-[10px] font-mono font-bold uppercase tracking-wider text-white hover:text-[#D1FF00] underline"
              >
                Manage
              </button>
            )}
          </div>
        </div>

      </div>

      {/* Row 2: View Count Brackets & Search Keyword */}
      <div className="pt-3 border-t border-white/10 space-y-3">
        <div className="flex items-center justify-between">
          <label className="text-xs font-mono font-bold uppercase tracking-wider text-white flex items-center space-x-1.5">
            <TrendingUp className="w-4 h-4 text-[#D1FF00]" />
            <span>View Count Tiers</span>
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {VIEW_TIERS.map((tier) => {
            const isSelected = config.selectedTiers.includes(tier.id);
            return (
              <button
                key={tier.id}
                type="button"
                onClick={() => toggleTier(tier.id)}
                className={`p-2.5 rounded-sm border text-left transition-all flex flex-col justify-between ${
                  isSelected
                    ? `${tier.colorClass} border-white/30`
                    : 'bg-black border-white/10 opacity-50 hover:opacity-100 text-white/50'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-xs font-mono font-bold uppercase tracking-wider">{tier.label}</span>
                  <div
                    className={`w-4 h-4 rounded-sm border flex items-center justify-center text-[10px] ${
                      isSelected ? 'bg-[#D1FF00] border-[#D1FF00] text-black' : 'border-white/20'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3 text-black stroke-[3]" />}
                  </div>
                </div>
                <span className="text-[10px] font-mono text-white/40 mt-1 block">
                  {tier.description}
                </span>
              </button>
            );
          })}
        </div>

        {/* Live Text Keyword Search */}
        <div className="relative pt-1">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-white/40">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={config.searchKeyword}
            onChange={(e) =>
              onChangeConfig((prev) => ({ ...prev, searchKeyword: e.target.value }))
            }
            placeholder="Search titles or channel names..."
            className="w-full pl-9 pr-4 py-2 bg-[#111] border border-white/10 rounded-sm text-xs font-mono text-white placeholder-white/30 outline-none focus:border-[#D1FF00]"
          />
        </div>

        {/* Niche Category Chips Filter */}
        <div className="pt-2 border-t border-white/5 space-y-1.5">
          <span className="text-[10px] font-mono text-white/40 uppercase tracking-wider block">
            Filter by Channel or Video Niche:
          </span>
          <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto pr-1 custom-scrollbar">
            {ALL_NICHE_NAMES.map((niche) => (
              <button
                key={niche}
                type="button"
                onClick={() =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    selectedNiche: niche,
                  }))
                }
                className={`px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-wider rounded-xs border transition-all ${
                  (config.selectedNiche || 'All') === niche
                    ? 'bg-[#D1FF00] text-black border-[#D1FF00] font-extrabold'
                    : 'bg-black text-white/60 border-white/10 hover:border-white/30 hover:text-white'
                }`}
              >
                {niche}
              </button>
            ))}
          </div>
        </div>
      </div>

    </div>
  );
};
