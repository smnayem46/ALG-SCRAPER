import React from 'react';
import { ScrapingStats, YouTubeVideo } from '../types';
import { VIEW_TIERS } from '../utils/youtubeParser';
import { Layers, Users, ShieldAlert, Calendar, BarChart3 } from 'lucide-react';

interface AnalyticsCardsProps {
  stats: ScrapingStats;
  videos: YouTubeVideo[];
}

export const AnalyticsCards: React.FC<AnalyticsCardsProps> = ({ stats, videos }) => {
  // Compute Tier Distribution
  const tierCounts = {
    mega: videos.filter((v) => v.categoryTier === 'mega').length,
    high: videos.filter((v) => v.categoryTier === 'high').length,
    mid: videos.filter((v) => v.categoryTier === 'mid').length,
    micro: videos.filter((v) => v.categoryTier === 'micro').length,
  };

  const totalFiltered = videos.length || 1;

  return (
    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-6 font-mono">
      
      {/* 1. Final Active Videos */}
      <div className="bg-[#0A0A0A] border border-white/10 rounded-sm p-3.5 flex items-center space-x-3 shadow-lg">
        <div className="p-2.5 bg-[#D1FF00]/10 text-[#D1FF00] rounded-sm border border-[#D1FF00]/20 shrink-0">
          <Layers className="w-5 h-5" />
        </div>
        <div>
          <span className="text-[10px] text-white/40 uppercase tracking-widest block font-bold">Ready List</span>
          <span className="text-xl font-bold text-[#D1FF00] tracking-tight">{stats.finalCount}</span>
          <span className="text-[9px] text-white/30 uppercase block">Passed filters</span>
        </div>
      </div>

      {/* 2. Unique Channels Filtered */}
      <div className="bg-[#0A0A0A] border border-white/10 rounded-sm p-3.5 flex items-center space-x-3 shadow-lg">
        <div className="p-2.5 bg-white/10 text-white rounded-sm border border-white/20 shrink-0">
          <Users className="w-5 h-5" />
        </div>
        <div>
          <span className="text-[10px] text-white/40 uppercase tracking-widest block font-bold">Dups Removed</span>
          <span className="text-xl font-bold text-white tracking-tight">{stats.filteredOutDuplicateChannel}</span>
          <span className="text-[9px] text-white/30 uppercase block">Unique channel rule</span>
        </div>
      </div>

      {/* 3. Live Streams Excluded */}
      <div className="bg-[#0A0A0A] border border-white/10 rounded-sm p-3.5 flex items-center space-x-3 shadow-lg">
        <div className="p-2.5 bg-white/10 text-white/70 rounded-sm border border-white/20 shrink-0">
          <ShieldAlert className="w-5 h-5" />
        </div>
        <div>
          <span className="text-[10px] text-white/40 uppercase tracking-widest block font-bold">Live Streams</span>
          <span className="text-xl font-bold text-white tracking-tight">{stats.filteredOutLiveStream}</span>
          <span className="text-[9px] text-white/30 uppercase block">Blocked streams</span>
        </div>
      </div>

      {/* 4. Date Filtered Out */}
      <div className="bg-[#0A0A0A] border border-white/10 rounded-sm p-3.5 flex items-center space-x-3 shadow-lg">
        <div className="p-2.5 bg-white/10 text-white/70 rounded-sm border border-white/20 shrink-0">
          <Calendar className="w-5 h-5" />
        </div>
        <div>
          <span className="text-[10px] text-white/40 uppercase tracking-widest block font-bold">Out of Range</span>
          <span className="text-xl font-bold text-white tracking-tight">{stats.filteredOutDate}</span>
          <span className="text-[9px] text-white/30 uppercase block">Older than 2 mos</span>
        </div>
      </div>

      {/* 5. View Tier Distribution */}
      <div className="col-span-2 lg:col-span-1 bg-[#0A0A0A] border border-white/10 rounded-sm p-3.5 flex flex-col justify-between shadow-lg">
        <div className="flex items-center justify-between mb-1">
          <span className="text-[10px] text-white/40 uppercase tracking-widest font-bold flex items-center gap-1">
            <BarChart3 className="w-3.5 h-3.5 text-[#D1FF00]" /> View Brackets
          </span>
        </div>

        {/* Tier Distribution Bar */}
        <div className="h-2 w-full bg-black rounded-sm overflow-hidden flex my-1 border border-white/10">
          <div
            style={{ width: `${(tierCounts.mega / totalFiltered) * 100}%` }}
            className="bg-[#D1FF00] h-full"
            title={`Mega: ${tierCounts.mega}`}
          />
          <div
            style={{ width: `${(tierCounts.high / totalFiltered) * 100}%` }}
            className="bg-white h-full"
            title={`High: ${tierCounts.high}`}
          />
          <div
            style={{ width: `${(tierCounts.mid / totalFiltered) * 100}%` }}
            className="bg-neutral-600 h-full"
            title={`Mid: ${tierCounts.mid}`}
          />
          <div
            style={{ width: `${(tierCounts.micro / totalFiltered) * 100}%` }}
            className="bg-neutral-800 h-full"
            title={`Micro: ${tierCounts.micro}`}
          />
        </div>

        <div className="flex items-center justify-between text-[10px] text-white/50">
          <span className="text-[#D1FF00] font-bold">{tierCounts.mega} M</span>
          <span className="text-white font-bold">{tierCounts.high} H</span>
          <span className="text-neutral-400">{tierCounts.mid} M</span>
          <span className="text-neutral-600">{tierCounts.micro} μ</span>
        </div>
      </div>

    </div>
  );
};
