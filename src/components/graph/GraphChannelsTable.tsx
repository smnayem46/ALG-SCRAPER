import React, { useState, useEffect } from 'react';
import { GraphDiscoveredChannel } from '../../types';
import { GraphChannelDetailModal } from './GraphChannelDetailModal';
import { safeFetchJson } from '../../utils/api';
import {
  Search,
  Filter,
  Download,
  Trash2,
  ExternalLink,
  Users,
  Mail,
  Globe,
  Key,
  ChevronLeft,
  ChevronRight,
  Eye,
  RefreshCw,
  CheckCircle2,
} from 'lucide-react';

interface GraphChannelsTableProps {
  runId?: string | null;
  selectedKeywordFilter?: string;
  onFilterChange?: (keyword: string) => void;
}

export const GraphChannelsTable: React.FC<GraphChannelsTableProps> = ({
  runId,
  selectedKeywordFilter,
  onFilterChange,
}) => {
  const [channels, setChannels] = useState<GraphDiscoveredChannel[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<GraphDiscoveredChannel | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [keywordFilter, setKeywordFilter] = useState(selectedKeywordFilter || 'all');
  const [countryFilter, setCountryFilter] = useState('All');
  const [languageFilter, setLanguageFilter] = useState('All');
  const [hasEmail, setHasEmail] = useState(false);
  const [minSubs, setMinSubs] = useState('');
  const [maxSubs, setMaxSubs] = useState('');

  // Pagination & Multi-select
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 15;
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    if (selectedKeywordFilter !== undefined) {
      setKeywordFilter(selectedKeywordFilter);
    }
  }, [selectedKeywordFilter]);

  const fetchChannels = async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams({
        runId: runId || 'all',
        keyword: keywordFilter,
        search,
        country: countryFilter,
        language: languageFilter,
        hasEmail: hasEmail ? 'true' : 'false',
        minSubs: minSubs || '0',
        maxSubs: maxSubs || '0',
      });

      const data = await safeFetchJson<{ success: boolean; channels: GraphDiscoveredChannel[] }>(`/api/discovery/graph/channels?${params.toString()}`);
      if (data?.success) {
        setChannels(data.channels || []);
      }
    } catch (err) {
      console.error('Error fetching graph channels:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchChannels();
    setCurrentPage(1);
  }, [runId, keywordFilter, search, countryFilter, languageFilter, hasEmail, minSubs, maxSubs]);

  const handleDeleteSelected = async () => {
    if (selectedIds.length === 0) return;
    if (!confirm(`Are you sure you want to delete ${selectedIds.length} channel(s)?`)) return;

    try {
      const data = await safeFetchJson<{ success: boolean }>('/api/discovery/graph/channels/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelIds: selectedIds }),
      });
      if (data?.success) {
        setSelectedIds([]);
        fetchChannels();
      }
    } catch (err) {
      console.error('Delete channels error:', err);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  };

  const toggleSelectAllPage = () => {
    const pageIds = paginatedChannels.map((c) => c.channelId);
    const allSelected = pageIds.every((id) => selectedIds.includes(id));

    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  // Pagination Logic
  const totalPages = Math.max(1, Math.ceil(channels.length / pageSize));
  const paginatedChannels = channels.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const formatSubscribers = (subs?: number | null) => {
    if (subs === null || subs === undefined) return 'Not Disclosed';
    if (subs === 0) return '0';
    if (subs >= 1000000) return `${(subs / 1000000).toFixed(1)}M`;
    if (subs >= 1000) return `${(subs / 1000).toFixed(1)}K`;
    return subs.toLocaleString();
  };

  // Available unique keywords for dropdown
  const allKeywords = Array.from(new Set(channels.flatMap((c) => c.keywords || [])));

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-5">
      {/* Table Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-[#D1FF00]" />
            Discovered Channels Database ({channels.length})
          </h3>
          <p className="text-xs text-zinc-400">
            Deduplicated channels discovered through Graph Discovery keywords & recommendation exploration.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={fetchChannels}
            className="p-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg transition-colors border border-zinc-700"
            title="Refresh Table"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          {selectedIds.length > 0 && (
            <button
              onClick={handleDeleteSelected}
              className="px-3 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Selected ({selectedIds.length})</span>
            </button>
          )}

          <a
            href={`/api/discovery/graph/export?format=csv&runId=${runId || 'all'}&keyword=${keywordFilter}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#D1FF00] hover:bg-[#b8e600] text-black font-bold text-xs rounded-lg transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </a>

          <a
            href={`/api/discovery/graph/export?format=json&runId=${runId || 'all'}&keyword=${keywordFilter}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 font-semibold text-xs rounded-lg transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>JSON</span>
          </a>
        </div>
      </div>

      {/* Filter Controls Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 pt-2 bg-zinc-950/60 p-3 border border-zinc-800 rounded-lg">
        {/* Search */}
        <div className="relative sm:col-span-2">
          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search channel name, handle, email..."
            className="w-full pl-8 pr-3 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#D1FF00]"
          />
        </div>

        {/* Keyword Filter */}
        <div className="flex items-center gap-1 bg-zinc-900 border border-zinc-700 rounded-lg px-2 py-1.5">
          <Key className="w-3.5 h-3.5 text-zinc-400" />
          <select
            value={keywordFilter}
            onChange={(e) => {
              setKeywordFilter(e.target.value);
              if (onFilterChange) onFilterChange(e.target.value);
            }}
            className="w-full bg-transparent text-xs text-zinc-300 focus:outline-none cursor-pointer"
          >
            <option value="all" className="bg-zinc-900">All Keywords</option>
            {allKeywords.map((kw, i) => (
              <option key={i} value={kw} className="bg-zinc-900">
                {kw}
              </option>
            ))}
          </select>
        </div>

        {/* Min Subscribers */}
        <input
          type="number"
          value={minSubs}
          onChange={(e) => setMinSubs(e.target.value)}
          placeholder="Min Subs (e.g. 10000)"
          className="px-3 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#D1FF00]"
        />

        {/* Email Only Toggle */}
        <label className="flex items-center gap-2 px-3 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-zinc-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={hasEmail}
            onChange={(e) => setHasEmail(e.target.checked)}
            className="rounded border-zinc-700 text-[#D1FF00] focus:ring-0 bg-zinc-900"
          />
          <Mail className="w-3.5 h-3.5 text-emerald-400" />
          <span>Has Email Only</span>
        </label>

        {/* Clear Filters */}
        <button
          onClick={() => {
            setSearch('');
            setKeywordFilter('all');
            setCountryFilter('All');
            setLanguageFilter('All');
            setHasEmail(false);
            setMinSubs('');
            setMaxSubs('');
            if (onFilterChange) onFilterChange('all');
          }}
          className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-400 text-xs rounded-lg transition-colors border border-zinc-700"
        >
          Reset Filters
        </button>
      </div>

      {/* Main Table */}
      <div className="border border-zinc-800 rounded-lg overflow-x-auto">
        <table className="w-full text-left text-xs text-zinc-300">
          <thead className="bg-zinc-950 text-zinc-400 font-semibold border-b border-zinc-800 uppercase tracking-wider">
            <tr>
              <th className="py-3 px-4 w-10">
                <input
                  type="checkbox"
                  checked={
                    paginatedChannels.length > 0 &&
                    paginatedChannels.every((c) => selectedIds.includes(c.channelId))
                  }
                  onChange={toggleSelectAllPage}
                  className="rounded border-zinc-700 text-[#D1FF00] focus:ring-0 bg-zinc-900 cursor-pointer"
                />
              </th>
              <th className="py-3 px-4">Channel</th>
              <th className="py-3 px-4">Found From Keywords</th>
              <th className="py-3 px-4">Subscribers</th>
              <th className="py-3 px-4">Country / Lang</th>
              <th className="py-3 px-4">Email</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60 bg-zinc-900/40">
            {paginatedChannels.length > 0 ? (
              paginatedChannels.map((chan) => (
                <tr key={chan.channelId} className="hover:bg-zinc-800/40 transition-colors">
                  <td className="py-3 px-4">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(chan.channelId)}
                      onChange={() => toggleSelect(chan.channelId)}
                      className="rounded border-zinc-700 text-[#D1FF00] focus:ring-0 bg-zinc-900 cursor-pointer"
                    />
                  </td>

                  {/* Channel Name */}
                  <td className="py-3 px-4 font-medium text-white">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center font-bold text-xs text-[#D1FF00]">
                        {chan.channelName.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="font-semibold text-white hover:text-[#D1FF00] cursor-pointer" onClick={() => setSelectedChannel(chan)}>
                            {chan.channelName}
                          </p>
                          {chan.internalChannelId && (
                            <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] font-mono text-[#D1FF00] border border-zinc-700 font-semibold">
                              {chan.internalChannelId}
                            </span>
                          )}
                        </div>
                        {chan.handle && (
                          <p className="text-[11px] text-zinc-400 font-mono">{chan.handle}</p>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* Keywords Badges */}
                  <td className="py-3 px-4 max-w-xs">
                    <div className="flex flex-wrap gap-1">
                      {chan.keywords && chan.keywords.length > 0 ? (
                        chan.keywords.map((kw, i) => (
                          <span
                            key={i}
                            onClick={() => {
                              setKeywordFilter(kw);
                              if (onFilterChange) onFilterChange(kw);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-800 hover:bg-[#D1FF00]/20 hover:text-[#D1FF00] border border-zinc-700 text-[11px] text-zinc-300 cursor-pointer transition-colors"
                          >
                            <Key className="w-2.5 h-2.5 text-[#D1FF00]" />
                            {kw}
                          </span>
                        ))
                      ) : (
                        <span className="text-zinc-500 italic">None</span>
                      )}
                    </div>
                  </td>

                  {/* Subscribers */}
                  <td className="py-3 px-4 font-mono font-bold text-white">
                    {formatSubscribers(chan.subscriberCount)}
                  </td>

                  {/* Country / Lang */}
                  <td className="py-3 px-4">
                    <div className="text-xs text-zinc-300">
                      <p>{chan.country || 'Unknown'}</p>
                      <p className="text-[10px] text-zinc-500">{chan.language || 'English'}</p>
                    </div>
                  </td>

                  {/* Public Email */}
                  <td className="py-3 px-4">
                    {chan.email ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        <Mail className="w-3 h-3" />
                        {chan.email}
                      </span>
                    ) : (
                      <span className="text-zinc-500 text-[11px] italic">Not found</span>
                    )}
                  </td>

                  {/* Actions */}
                  <td className="py-3 px-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => setSelectedChannel(chan)}
                        className="p-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-md transition-colors"
                        title="View Details"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>

                      <a
                        href={chan.channelUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="p-1.5 bg-zinc-800 hover:bg-[#D1FF00] hover:text-black text-zinc-200 rounded-md transition-colors"
                        title="Open YouTube"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={7} className="py-8 text-center text-zinc-500 italic">
                  {loading ? 'Loading discovered channels...' : 'No channels match current filter criteria.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="flex items-center justify-between pt-2">
        <p className="text-xs text-zinc-400 font-mono">
          Showing {channels.length === 0 ? 0 : (currentPage - 1) * pageSize + 1} -{' '}
          {Math.min(currentPage * pageSize, channels.length)} of {channels.length} channels
        </p>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={currentPage === 1}
            className="p-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-300 rounded-lg transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <span className="text-xs font-mono text-zinc-300">
            Page {currentPage} of {totalPages}
          </span>

          <button
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={currentPage === totalPages}
            className="p-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-300 rounded-lg transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Detail Modal */}
      {selectedChannel && (
        <GraphChannelDetailModal
          channel={selectedChannel}
          onClose={() => setSelectedChannel(null)}
          onFilterByKeyword={(kw) => {
            setKeywordFilter(kw);
            if (onFilterChange) onFilterChange(kw);
          }}
        />
      )}
    </div>
  );
};
