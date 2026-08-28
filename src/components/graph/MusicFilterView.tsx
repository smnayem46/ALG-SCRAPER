import React, { useState, useEffect } from 'react';
import {
  Music,
  ShieldCheck,
  Trash2,
  RotateCcw,
  Search,
  Filter,
  Plus,
  X,
  CheckCircle2,
  ExternalLink,
  AlertCircle,
  Sliders,
  Check,
  RefreshCw,
} from 'lucide-react';
import { FilteredMusicContent, MusicFilterConfig, MusicClassification } from '../../types';
import { safeFetchJson } from '../../utils/api';

export const MusicFilterView: React.FC = () => {
  const [config, setConfig] = useState<MusicFilterConfig>({
    enabled: true,
    thresholdScore: 70,
    whitelistKeywords: ['tutorial', 'review', 'podcast', 'breakdown', 'interview'],
    blacklistKeywords: ['official video', 'official audio', 'vevo', 'records', 'lyrics', 'topic'],
  });

  const [filteredList, setFilteredList] = useState<FilteredMusicContent[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedClassification, setSelectedClassification] = useState<string>('All');
  const [selectedSource, setSelectedSource] = useState<string>('All');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Whitelist / Blacklist Input State
  const [newWhitelistTag, setNewWhitelistTag] = useState<string>('');
  const [newBlacklistTag, setNewBlacklistTag] = useState<string>('');
  const [savingConfig, setSavingConfig] = useState<boolean>(false);
  const [configMessage, setConfigMessage] = useState<string | null>(null);

  // Fetch Config and Filtered Items
  const fetchData = async () => {
    setLoading(true);
    try {
      const [configData, filteredData] = await Promise.all([
        safeFetchJson<{ success: boolean; config: MusicFilterConfig }>('/api/discovery/music-filter/config'),
        safeFetchJson<{ success: boolean; filteredContent: FilteredMusicContent[] }>('/api/discovery/music-filter/filtered'),
      ]);

      if (configData?.success && configData.config) {
        setConfig(configData.config);
      }

      if (filteredData?.success && Array.isArray(filteredData.filteredContent)) {
        setFilteredList(filteredData.filteredContent);
      }
    } catch (err) {
      console.error('Failed to fetch music filter data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Save Config to Server
  const handleSaveConfig = async (updatedConfig: MusicFilterConfig) => {
    setSavingConfig(true);
    setConfigMessage(null);
    try {
      const data = await safeFetchJson<{ success: boolean; config: MusicFilterConfig }>('/api/discovery/music-filter/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedConfig),
      });
      if (data?.success && data.config) {
        setConfig(data.config);
        setConfigMessage('Music filter configuration updated successfully.');
        setTimeout(() => setConfigMessage(null), 3000);
      }
    } catch (err) {
      console.error('Save config failed:', err);
    } finally {
      setSavingConfig(false);
    }
  };

  // Toggle Filter Enable/Disable
  const handleToggleEnable = () => {
    const updated = { ...config, enabled: !config.enabled };
    setConfig(updated);
    handleSaveConfig(updated);
  };

  // Threshold Change
  const handleThresholdChange = (val: number) => {
    const updated = { ...config, thresholdScore: val };
    setConfig(updated);
    handleSaveConfig(updated);
  };

  // Whitelist Add / Remove
  const handleAddWhitelist = () => {
    const tag = newWhitelistTag.trim().toLowerCase();
    if (!tag || config.whitelistKeywords.includes(tag)) return;
    const updated = {
      ...config,
      whitelistKeywords: [...config.whitelistKeywords, tag],
    };
    setConfig(updated);
    setNewWhitelistTag('');
    handleSaveConfig(updated);
  };

  const handleRemoveWhitelist = (tag: string) => {
    const updated = {
      ...config,
      whitelistKeywords: config.whitelistKeywords.filter((k) => k !== tag),
    };
    setConfig(updated);
    handleSaveConfig(updated);
  };

  // Blacklist Add / Remove
  const handleAddBlacklist = () => {
    const tag = newBlacklistTag.trim().toLowerCase();
    if (!tag || config.blacklistKeywords.includes(tag)) return;
    const updated = {
      ...config,
      blacklistKeywords: [...config.blacklistKeywords, tag],
    };
    setConfig(updated);
    setNewBlacklistTag('');
    handleSaveConfig(updated);
  };

  const handleRemoveBlacklist = (tag: string) => {
    const updated = {
      ...config,
      blacklistKeywords: config.blacklistKeywords.filter((k) => k !== tag),
    };
    setConfig(updated);
    handleSaveConfig(updated);
  };

  // Clear Filtered Content List
  const handleClearFiltered = async () => {
    if (!window.confirm('Are you sure you want to clear all filtered music records?')) return;
    try {
      const data = await safeFetchJson<{ success: boolean }>('/api/discovery/music-filter/clear', { method: 'POST' });
      if (data?.success) {
        setFilteredList([]);
        setSelectedIds([]);
      }
    } catch (err) {
      console.error('Failed to clear filtered content:', err);
    }
  };

  // Restore Channels
  const handleRestoreSelected = async (idsToRestore?: string[]) => {
    const targetIds = idsToRestore || selectedIds;
    if (targetIds.length === 0) return;

    try {
      const data = await safeFetchJson<{ success: boolean }>('/api/discovery/music-filter/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelIds: targetIds }),
      });
      if (data?.success) {
        fetchData();
        setSelectedIds((prev) => prev.filter((id) => !targetIds.includes(id)));
      }
    } catch (err) {
      console.error('Restore failed:', err);
    }
  };

  // Select / Deselect All
  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedIds(filteredList.map((item) => item.channelId || item.id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  // Filtered List based on search and dropdowns
  const displayedList = filteredList.filter((item) => {
    const matchesSearch =
      !searchQuery ||
      item.channelName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (item.sampleVideoTitle && item.sampleVideoTitle.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (item.sourceKeyword && item.sourceKeyword.toLowerCase().includes(searchQuery.toLowerCase()));

    const matchesClass =
      selectedClassification === 'All' || item.classification === selectedClassification;

    const matchesSource = selectedSource === 'All' || item.source === selectedSource;

    return matchesSearch && matchesClass && matchesSource;
  });

  const getClassificationBadge = (classification: MusicClassification, score: number) => {
    switch (classification) {
      case 'MUSIC_VIDEO':
        return <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-purple-950/80 text-purple-400 border border-purple-800/50">Music Video ({score})</span>;
      case 'MUSIC_CHANNEL':
        return <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-indigo-950/80 text-indigo-400 border border-indigo-800/50">Music Channel ({score})</span>;
      case 'RECORD_LABEL':
        return <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-rose-950/80 text-rose-400 border border-rose-800/50">Record Label ({score})</span>;
      case 'OFFICIAL_ARTIST':
        return <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-amber-950/80 text-amber-400 border border-amber-800/50">Official Artist ({score})</span>;
      case 'MUSIC_PRODUCER':
        return <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-cyan-950/80 text-cyan-400 border border-cyan-800/50">Producer/Beatmaker ({score})</span>;
      default:
        return <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-zinc-800 text-zinc-300">Music Content ({score})</span>;
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Control Settings */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-zinc-800">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-lg">
              <Music className="w-6 h-6 text-amber-400" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span>Music & Song Content Exclusion System</span>
                {config.enabled ? (
                  <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded-full bg-emerald-950 text-emerald-400 border border-emerald-800">
                    Active
                  </span>
                ) : (
                  <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded-full bg-zinc-800 text-zinc-400">
                    Disabled
                  </span>
                )}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Automatically screens YouTube search & recommendations to exclude songs, music videos, record labels, and artist channels while preserving tutorial & review creators.
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-3">
            <button
              onClick={handleToggleEnable}
              className={`px-4 py-2 text-xs font-bold uppercase rounded-lg transition-all cursor-pointer flex items-center space-x-2 ${
                config.enabled
                  ? 'bg-amber-500 hover:bg-amber-400 text-black shadow-md'
                  : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-zinc-700'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{config.enabled ? 'Filter Enabled' : 'Enable Music Filter'}</span>
            </button>

            <button
              onClick={fetchData}
              className="p-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-zinc-700 rounded-lg transition-colors cursor-pointer"
              title="Refresh List"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {configMessage && (
          <div className="mt-3 p-2 bg-emerald-950/60 border border-emerald-800/80 text-emerald-300 text-xs rounded flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>{configMessage}</span>
          </div>
        )}

        {/* Filter Configuration Parameters */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-5">
          {/* Sensitivity Threshold Slider */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-zinc-300 flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-amber-400" />
                <span>Filter Sensitivity Threshold</span>
              </span>
              <span className="font-mono font-bold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                Score &ge; {config.thresholdScore}
              </span>
            </div>
            <input
              type="range"
              min="30"
              max="90"
              step="5"
              value={config.thresholdScore}
              onChange={(e) => handleThresholdChange(Number(e.target.value))}
              className="w-full accent-amber-500 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-zinc-500 font-mono">
              <span>Strict (30+)</span>
              <span>Balanced (70)</span>
              <span>Relaxed (90+)</span>
            </div>
          </div>

          {/* Whitelist Keywords */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-zinc-300">
              Whitelist Keywords (Bypass Filter)
            </label>
            <div className="flex space-x-2">
              <input
                type="text"
                value={newWhitelistTag}
                onChange={(e) => setNewWhitelistTag(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddWhitelist()}
                placeholder="e.g. tutorial, review, podcast"
                className="flex-1 bg-black border border-zinc-800 rounded px-2.5 py-1 text-xs text-white placeholder-zinc-600 focus:outline-none focus:border-amber-500/50"
              />
              <button
                onClick={handleAddWhitelist}
                className="px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 text-white rounded text-xs font-bold transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
              {config.whitelistKeywords.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center space-x-1 px-2 py-0.5 bg-emerald-950/60 border border-emerald-800/60 text-emerald-300 text-[10px] rounded font-mono"
                >
                  <span>{tag}</span>
                  <button
                    onClick={() => handleRemoveWhitelist(tag)}
                    className="hover:text-red-400 cursor-pointer ml-0.5"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>

          {/* Blacklist Keywords */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-zinc-300">
              Blacklist Keywords (Strict Music Match)
            </label>
            <div className="flex space-x-2">
              <input
                type="text"
                value={newBlacklistTag}
                onChange={(e) => setNewBlacklistTag(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddBlacklist()}
                placeholder="e.g. vevo, records, album"
                className="flex-1 bg-black border border-zinc-800 rounded px-2.5 py-1 text-xs text-white placeholder-zinc-600 focus:outline-none focus:border-amber-500/50"
              />
              <button
                onClick={handleAddBlacklist}
                className="px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 text-white rounded text-xs font-bold transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
              {config.blacklistKeywords.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center space-x-1 px-2 py-0.5 bg-rose-950/60 border border-rose-800/60 text-rose-300 text-[10px] rounded font-mono"
                >
                  <span>{tag}</span>
                  <button
                    onClick={() => handleRemoveBlacklist(tag)}
                    className="hover:text-red-400 cursor-pointer ml-0.5"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Table Action Bar & Search Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Search Bar */}
          <div className="relative min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search filtered channels/videos..."
              className="w-full bg-zinc-900 border border-zinc-800 rounded-lg pl-9 pr-3 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500/50"
            />
          </div>

          {/* Classification Filter */}
          <select
            value={selectedClassification}
            onChange={(e) => setSelectedClassification(e.target.value)}
            className="bg-zinc-900 border border-zinc-800 text-zinc-300 text-xs rounded-lg px-3 py-1.5 focus:outline-none cursor-pointer"
          >
            <option value="All">All Classifications</option>
            <option value="MUSIC_VIDEO">Music Video</option>
            <option value="MUSIC_CHANNEL">Music Channel</option>
            <option value="RECORD_LABEL">Record Label</option>
            <option value="OFFICIAL_ARTIST">Official Artist</option>
            <option value="MUSIC_PRODUCER">Producer/Beatmaker</option>
          </select>

          {/* Source Filter */}
          <select
            value={selectedSource}
            onChange={(e) => setSelectedSource(e.target.value)}
            className="bg-zinc-900 border border-zinc-800 text-zinc-300 text-xs rounded-lg px-3 py-1.5 focus:outline-none cursor-pointer"
          >
            <option value="All">All Sources</option>
            <option value="GRAPH">Graph Discovery</option>
            <option value="KEYWORD">Keyword Discovery</option>
            <option value="RECOMMENDATION">Recommendations</option>
          </select>
        </div>

        {/* Selected Actions */}
        <div className="flex items-center space-x-2">
          {selectedIds.length > 0 && (
            <button
              onClick={() => handleRestoreSelected()}
              className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-lg transition-colors cursor-pointer flex items-center space-x-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore Selected ({selectedIds.length})</span>
            </button>
          )}

          {filteredList.length > 0 && (
            <button
              onClick={handleClearFiltered}
              className="px-3 py-1.5 bg-zinc-900 hover:bg-rose-950 border border-zinc-800 hover:border-rose-800 text-zinc-400 hover:text-rose-300 font-bold text-xs rounded-lg transition-colors cursor-pointer flex items-center space-x-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Filtered Records</span>
            </button>
          )}
        </div>
      </div>

      {/* Filtered Content Data Table */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-lg overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-zinc-500 text-xs font-mono">
            Loading filtered music records...
          </div>
        ) : displayedList.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <div className="w-12 h-12 bg-amber-500/10 border border-amber-500/20 text-amber-400 rounded-full flex items-center justify-center mx-auto">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div className="text-sm font-bold text-zinc-300">
              No Filtered Music Records Found
            </div>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              The scraper actively screens search results & recommendations. Songs, official music videos, and record label channels will be listed here automatically when encountered.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-zinc-300 font-mono">
              <thead className="bg-black/60 text-zinc-400 uppercase text-[10px] border-b border-zinc-800">
                <tr>
                  <th className="p-3.5 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={
                        displayedList.length > 0 &&
                        displayedList.every((item) =>
                          selectedIds.includes(item.channelId || item.id)
                        )
                      }
                      onChange={(e) => handleSelectAll(e.target.checked)}
                      className="rounded accent-amber-500 cursor-pointer"
                    />
                  </th>
                  <th className="p-3.5">Channel / Creator</th>
                  <th className="p-3.5">Classification & Score</th>
                  <th className="p-3.5">Sample Video / Signals</th>
                  <th className="p-3.5">Source</th>
                  <th className="p-3.5">Filtered Date</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {displayedList.map((item) => {
                  const itemKey = item.channelId || item.id;
                  const isSelected = selectedIds.includes(itemKey);

                  return (
                    <tr
                      key={itemKey}
                      className={`hover:bg-zinc-800/40 transition-colors ${
                        isSelected ? 'bg-amber-500/5' : ''
                      }`}
                    >
                      <td className="p-3.5 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleSelect(itemKey)}
                          className="rounded accent-amber-500 cursor-pointer"
                        />
                      </td>

                      <td className="p-3.5">
                        <div className="font-bold text-white flex items-center space-x-1.5">
                          <span>{item.channelName}</span>
                          <a
                            href={item.channelUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-zinc-500 hover:text-amber-400 transition-colors"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                        {item.publicBusinessEmail && (
                          <div className="text-[10px] text-emerald-400 mt-0.5">
                            {item.publicBusinessEmail}
                          </div>
                        )}
                        {item.subscriberCount !== null && item.subscriberCount !== undefined && (
                          <div className="text-[10px] text-zinc-500 mt-0.5">
                            {item.subscriberCount.toLocaleString()} subs
                          </div>
                        )}
                      </td>

                      <td className="p-3.5">
                        {getClassificationBadge(item.classification, item.musicScore)}
                      </td>

                      <td className="p-3.5 max-w-xs">
                        {item.sampleVideoTitle ? (
                          <div className="text-zinc-300 font-sans text-xs truncate">
                            {item.sampleVideoTitle}
                          </div>
                        ) : (
                          <div className="text-zinc-500 text-[10px] italic">No video title</div>
                        )}
                        <div className="flex flex-wrap gap-1 mt-1">
                          {item.matchedSignals.map((sig, idx) => (
                            <span
                              key={idx}
                              className="px-1.5 py-0.5 bg-zinc-800 text-zinc-400 text-[9px] rounded"
                            >
                              {sig}
                            </span>
                          ))}
                        </div>
                      </td>

                      <td className="p-3.5">
                        <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-zinc-800 text-zinc-300">
                          {item.source}
                        </span>
                        {item.sourceKeyword && (
                          <div className="text-[10px] text-zinc-500 mt-0.5">
                            KW: {item.sourceKeyword}
                          </div>
                        )}
                      </td>

                      <td className="p-3.5 text-zinc-400 text-[10px]">
                        {new Date(item.filteredAt).toLocaleString()}
                      </td>

                      <td className="p-3.5 text-right">
                        <button
                          onClick={() => handleRestoreSelected([itemKey])}
                          className="px-2.5 py-1 bg-zinc-800 hover:bg-emerald-900 border border-zinc-700 hover:border-emerald-700 text-zinc-300 hover:text-emerald-300 text-[10px] font-bold rounded transition-colors cursor-pointer inline-flex items-center space-x-1"
                          title="Restore Channel to Discovery"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Restore</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
