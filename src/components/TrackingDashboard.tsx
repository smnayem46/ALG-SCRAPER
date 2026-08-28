import React, { useState, useEffect } from 'react';
import {
  BarChart3,
  CheckCircle2,
  PieChart,
  History,
  TrendingUp,
  FileSpreadsheet,
  Users,
  Search,
  ArrowUpRight,
  Target,
  Sparkles,
  Download,
  Trash2,
  Clock,
  Layers,
  Filter,
  ExternalLink,
  PlusCircle,
  Activity,
  Award,
} from 'lucide-react';
import { YouTubeVideo, ScrapingStats, ActivityLogItem } from '../types';
import { CATEGORIZED_NICHES } from '../constants/niches';

interface TrackingDashboardProps {
  scrapedVideos: YouTubeVideo[];
  filteredVideos: YouTubeVideo[];
  stats: ScrapingStats;
  activityLogs: ActivityLogItem[];
  onClearLogs: () => void;
  onAddManualLog: (title: string, details: string) => void;
  onSwitchTab: (tab: 'workspace' | 'dashboard') => void;
}

export const TrackingDashboard: React.FC<TrackingDashboardProps> = ({
  scrapedVideos,
  filteredVideos,
  stats,
  activityLogs,
  onClearLogs,
  onAddManualLog,
  onSwitchTab,
}) => {
  const [targetGoal, setTargetGoal] = useState<number>(100);
  const [manualNote, setManualNote] = useState('');
  const [manualTitle, setManualTitle] = useState('');
  const [filterType, setFilterType] = useState<string>('all');

  // Compute Unique Channel Count
  const uniqueChannelsCount = new Set(filteredVideos.map((v) => v.channelName.toLowerCase())).size;

  // Compute Niche Breakdown
  const nicheMap: Record<string, number> = {};
  filteredVideos.forEach((v) => {
    const nicheName = v.niche || 'General / Unassigned';
    nicheMap[nicheName] = (nicheMap[nicheName] || 0) + 1;
  });

  const nicheEntries = Object.entries(nicheMap).sort((a, b) => b[1] - a[1]);

  // Compute View Tier Breakdown
  const tierCounts = {
    mega: filteredVideos.filter((v) => v.categoryTier === 'mega').length,
    high: filteredVideos.filter((v) => v.categoryTier === 'high').length,
    mid: filteredVideos.filter((v) => v.categoryTier === 'mid').length,
    micro: filteredVideos.filter((v) => v.categoryTier === 'micro').length,
  };

  // Compute Goal Progress Percentage
  const goalProgress = Math.min(Math.round((filteredVideos.length / targetGoal) * 100), 100);

  // Filtered Activity Logs
  const displayedLogs = activityLogs.filter((log) => {
    if (filterType === 'all') return true;
    return log.type === filterType;
  });

  const handleAddCustomNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualTitle.trim()) return;
    onAddManualLog(manualTitle.trim(), manualNote.trim() || 'Manual tracking note added by user.');
    setManualTitle('');
    setManualNote('');
  };

  return (
    <div className="space-y-6 font-mono text-white animate-fade-in">
      
      {/* 1. Header Banner */}
      <div className="bg-[#0A0A0A] border border-white/10 rounded-sm p-6 shadow-2xl relative overflow-hidden">
        <div className="absolute right-0 top-0 bottom-0 w-1/3 bg-gradient-to-l from-[#D1FF00]/10 to-transparent pointer-events-none" />
        
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div>
            <div className="flex items-center space-x-2">
              <span className="px-2 py-0.5 text-[9px] font-bold uppercase tracking-widest bg-[#D1FF00] text-black rounded-xs">
                ANALYTICS & ACTIVITY
              </span>
              <span className="text-xs text-white/40">Real-time Lead Pipeline Tracking</span>
            </div>
            <h2 className="text-2xl font-black italic uppercase tracking-tight text-white mt-1 flex items-center space-x-2">
              <Activity className="w-6 h-6 text-[#D1FF00]" />
              <span>Extraction Command Dashboard</span>
            </h2>
            <p className="text-xs text-white/60 mt-1 max-w-2xl font-sans">
              Track your lead generation progress, campaign goal targets, niche distribution, and audit every scraping & export action performed in this session.
            </p>
          </div>

          <div className="flex items-center space-x-3 shrink-0">
            <button
              onClick={() => onSwitchTab('workspace')}
              className="px-4 py-2.5 bg-[#D1FF00] hover:bg-white text-black font-extrabold uppercase text-xs rounded-sm transition-all flex items-center space-x-2"
            >
              <span>Back to Lead Workspace</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* 2. Top KPI Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        
        <div className="bg-[#0A0A0A] border border-white/10 p-5 rounded-sm space-y-2">
          <div className="flex items-center justify-between text-white/50 text-xs uppercase tracking-wider">
            <span>Total Scraped Videos</span>
            <Layers className="w-4 h-4 text-[#D1FF00]" />
          </div>
          <div className="text-3xl font-black text-white font-mono">
            {stats.totalScraped}
          </div>
          <div className="text-[11px] text-white/40 flex items-center space-x-1">
            <span className="text-[#D1FF00]">100%</span>
            <span>raw extraction pool</span>
          </div>
        </div>

        <div className="bg-[#0A0A0A] border border-[#D1FF00]/40 p-5 rounded-sm space-y-2 bg-gradient-to-b from-[#D1FF00]/5 to-transparent">
          <div className="flex items-center justify-between text-white/60 text-xs uppercase tracking-wider">
            <span>Active Lead Pipeline</span>
            <Target className="w-4 h-4 text-[#D1FF00]" />
          </div>
          <div className="text-3xl font-black text-[#D1FF00] font-mono">
            {filteredVideos.length}
          </div>
          <div className="text-[11px] text-white/50 flex items-center space-x-1">
            <span>Passed all date & niche filters</span>
          </div>
        </div>

        <div className="bg-[#0A0A0A] border border-white/10 p-5 rounded-sm space-y-2">
          <div className="flex items-center justify-between text-white/50 text-xs uppercase tracking-wider">
            <span>Unique Creators / Channels</span>
            <Users className="w-4 h-4 text-[#D1FF00]" />
          </div>
          <div className="text-3xl font-black text-white font-mono">
            {uniqueChannelsCount}
          </div>
          <div className="text-[11px] text-white/40">
            {filteredVideos.length > 0
              ? `${Math.round((uniqueChannelsCount / filteredVideos.length) * 100)}% unique ratio`
              : '0% ratio'}
          </div>
        </div>

        <div className="bg-[#0A0A0A] border border-white/10 p-5 rounded-sm space-y-2">
          <div className="flex items-center justify-between text-white/50 text-xs uppercase tracking-wider">
            <span>Campaign Goal Target</span>
            <Award className="w-4 h-4 text-[#D1FF00]" />
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-black text-white">{goalProgress}%</span>
            <span className="text-xs text-white/40">{filteredVideos.length} / {targetGoal} Leads</span>
          </div>
          {/* Progress Bar */}
          <div className="w-full bg-white/10 h-2 rounded-full overflow-hidden">
            <div
              className="bg-[#D1FF00] h-full transition-all duration-500"
              style={{ width: `${goalProgress}%` }}
            />
          </div>
        </div>

      </div>

      {/* 3. Niche Distribution & Performance Tiers Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Niche Breakdown Card */}
        <div className="lg:col-span-2 bg-[#0A0A0A] border border-white/10 p-5 rounded-sm space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-white/10">
            <h3 className="text-xs font-bold uppercase tracking-wider text-white flex items-center space-x-2">
              <PieChart className="w-4 h-4 text-[#D1FF00]" />
              <span>Niche & Category Lead Distribution</span>
            </h3>
            <span className="text-[11px] text-white/40">
              {nicheEntries.length} Niche{nicheEntries.length !== 1 ? 's' : ''} Identified
            </span>
          </div>

          {nicheEntries.length === 0 ? (
            <div className="p-8 text-center text-white/40 text-xs space-y-2">
              <p>No active leads found in the pipeline.</p>
              <button
                onClick={() => onSwitchTab('workspace')}
                className="px-3 py-1.5 bg-[#D1FF00] text-black font-bold uppercase text-xs rounded-xs"
              >
                Go to Workspace to Scrape Leads
              </button>
            </div>
          ) : (
            <div className="space-y-3 max-h-72 overflow-y-auto pr-1 custom-scrollbar">
              {nicheEntries.map(([nicheName, count]) => {
                const percentage = Math.round((count / filteredVideos.length) * 100);
                return (
                  <div key={nicheName} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-white truncate max-w-[280px]">
                        {nicheName}
                      </span>
                      <span className="text-white/60 font-mono">
                        <strong className="text-[#D1FF00]">{count}</strong> ({percentage}%)
                      </span>
                    </div>
                    <div className="w-full bg-white/5 h-2 rounded-full overflow-hidden border border-white/5">
                      <div
                        className="bg-[#D1FF00] h-full transition-all duration-300"
                        style={{ width: `${percentage}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* View Performance Tier Breakdown */}
        <div className="bg-[#0A0A0A] border border-white/10 p-5 rounded-sm space-y-4 flex flex-col justify-between">
          <div>
            <div className="pb-3 border-b border-white/10">
              <h3 className="text-xs font-bold uppercase tracking-wider text-white flex items-center space-x-2">
                <BarChart3 className="w-4 h-4 text-[#D1FF00]" />
                <span>View Performance Tiers</span>
              </h3>
              <p className="text-[11px] text-white/40 mt-0.5">
                Distribution by channel view velocity
              </p>
            </div>

            <div className="space-y-3 mt-4">
              
              <div className="flex items-center justify-between p-2.5 bg-[#111] border border-purple-500/30 rounded-xs">
                <div className="flex items-center space-x-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-purple-500" />
                  <span className="text-xs text-white font-bold">Mega Viral (&gt;1M)</span>
                </div>
                <span className="text-xs font-bold font-mono text-purple-400">{tierCounts.mega}</span>
              </div>

              <div className="flex items-center justify-between p-2.5 bg-[#111] border border-[#D1FF00]/30 rounded-xs">
                <div className="flex items-center space-x-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#D1FF00]" />
                  <span className="text-xs text-white font-bold">High Performing (250K - 1M)</span>
                </div>
                <span className="text-xs font-bold font-mono text-[#D1FF00]">{tierCounts.high}</span>
              </div>

              <div className="flex items-center justify-between p-2.5 bg-[#111] border border-blue-500/30 rounded-xs">
                <div className="flex items-center space-x-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-400" />
                  <span className="text-xs text-white font-bold">Mid Performing (50K - 250K)</span>
                </div>
                <span className="text-xs font-bold font-mono text-blue-400">{tierCounts.mid}</span>
              </div>

              <div className="flex items-center justify-between p-2.5 bg-[#111] border border-white/10 rounded-xs">
                <div className="flex items-center space-x-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-white/40" />
                  <span className="text-xs text-white font-bold">Micro Niche (&lt;50K)</span>
                </div>
                <span className="text-xs font-bold font-mono text-white/60">{tierCounts.micro}</span>
              </div>

            </div>
          </div>

          {/* Goal Adjustment */}
          <div className="pt-3 border-t border-white/10 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-white/60">Campaign Target:</span>
              <select
                value={targetGoal}
                onChange={(e) => setTargetGoal(Number(e.target.value))}
                className="bg-black border border-white/20 text-white text-xs p-1 rounded-xs font-mono"
              >
                <option value={50}>50 Leads</option>
                <option value={100}>100 Leads</option>
                <option value={250}>250 Leads</option>
                <option value={500}>500 Leads</option>
                <option value={1000}>1,000 Leads</option>
                <option value={2500}>2,500 Leads</option>
                <option value={5000}>5,000 Leads</option>
                <option value={10000}>10,000 Leads (Uncapped)</option>
              </select>
            </div>
          </div>
        </div>

      </div>

      {/* 4. Activity Audit Log & Manual Tracking Note */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Activity Log List */}
        <div className="lg:col-span-2 bg-[#0A0A0A] border border-white/10 p-5 rounded-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
            <div className="flex items-center space-x-2">
              <History className="w-4 h-4 text-[#D1FF00]" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                Session Action & Audit History ({activityLogs.length})
              </h3>
            </div>

            <div className="flex items-center space-x-2">
              {/* Type Filter */}
              <select
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
                className="bg-black border border-white/20 text-white text-[11px] p-1 rounded-xs font-mono"
              >
                <option value="all">All Event Types</option>
                <option value="scrape">Scrape Events</option>
                <option value="similar_find">Similar Creator Discoveries</option>
                <option value="export">Exports</option>
                <option value="open_tabs">Tab Openings</option>
                <option value="filter">Filter Changes</option>
              </select>

              {activityLogs.length > 0 && (
                <button
                  onClick={onClearLogs}
                  className="px-2 py-1 bg-red-950/40 border border-red-500/30 text-red-300 hover:bg-red-900/50 text-[10px] font-bold uppercase rounded-xs transition-colors flex items-center space-x-1"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear History</span>
                </button>
              )}
            </div>
          </div>

          {displayedLogs.length === 0 ? (
            <div className="p-8 text-center text-white/40 text-xs space-y-1">
              <p>No activity logs recorded yet.</p>
              <p className="text-[10px] text-white/30">
                Actions like pasting YouTube text, finding similar channels, exporting CSV/Sheets, or opening tabs will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1 custom-scrollbar">
              {displayedLogs.map((log) => (
                <div
                  key={log.id}
                  className="p-3 bg-[#111] border border-white/5 hover:border-white/20 rounded-xs transition-colors flex items-start justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center space-x-2">
                      <span className="px-1.5 py-0.2 text-[9px] font-bold uppercase rounded-2xs bg-[#D1FF00]/10 text-[#D1FF00] border border-[#D1FF00]/30">
                        {log.type.replace('_', ' ')}
                      </span>
                      <span className="text-xs font-bold text-white">{log.title}</span>
                    </div>
                    <p className="text-[11px] text-white/60 font-sans">{log.details}</p>
                  </div>

                  <span className="text-[10px] text-white/40 font-mono shrink-0 flex items-center space-x-1">
                    <Clock className="w-3 h-3" />
                    <span>{log.timestamp}</span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Add Manual Tracking Note / Log Entry */}
        <div className="bg-[#0A0A0A] border border-white/10 p-5 rounded-sm space-y-4">
          <div className="pb-3 border-b border-white/10">
            <h3 className="text-xs font-bold uppercase tracking-wider text-white flex items-center space-x-2">
              <PlusCircle className="w-4 h-4 text-[#D1FF00]" />
              <span>Add Custom Outreach Note</span>
            </h3>
            <p className="text-[11px] text-white/40 mt-0.5">
              Record manual campaign notes, email outreach status, or deal terms.
            </p>
          </div>

          <form onSubmit={handleAddCustomNote} className="space-y-3">
            <div>
              <label className="text-[10px] font-bold uppercase text-white/60 block mb-1">
                Note Title / Action:
              </label>
              <input
                type="text"
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="e.g., Emailed 15 Tech Channels, Sheet Shared with Client..."
                className="w-full p-2 bg-black border border-white/10 rounded-xs text-xs text-white placeholder-white/30 focus:outline-none focus:border-[#D1FF00]"
              />
            </div>

            <div>
              <label className="text-[10px] font-bold uppercase text-white/60 block mb-1">
                Details / Notes:
              </label>
              <textarea
                value={manualNote}
                onChange={(e) => setManualNote(e.target.value)}
                placeholder="Details about outreach, sponsor rates, or responses..."
                rows={3}
                className="w-full p-2 bg-black border border-white/10 rounded-xs text-xs text-white placeholder-white/30 focus:outline-none focus:border-[#D1FF00]"
              />
            </div>

            <button
              type="submit"
              disabled={!manualTitle.trim()}
              className="w-full py-2 bg-[#D1FF00] hover:bg-white disabled:opacity-40 text-black font-extrabold uppercase text-xs rounded-xs transition-colors"
            >
              Log Custom Note
            </button>
          </form>
        </div>

      </div>

    </div>
  );
};
