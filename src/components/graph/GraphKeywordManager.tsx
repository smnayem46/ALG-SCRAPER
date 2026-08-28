import React, { useState, useEffect } from 'react';
import { GraphDiscoveryKeyword } from '../../types';
import { safeFetchJson } from '../../utils/api';
import {
  Upload,
  Plus,
  Trash2,
  Search,
  Filter,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  Download,
  AlertCircle,
  FileText,
  Key,
  RefreshCw,
  Sparkles,
} from 'lucide-react';

interface GraphKeywordManagerProps {
  onKeywordsUpdated?: () => void;
  activeRunId?: string | null;
}

export const GraphKeywordManager: React.FC<GraphKeywordManagerProps> = ({
  onKeywordsUpdated,
  activeRunId,
}) => {
  const [keywords, setKeywords] = useState<GraphDiscoveryKeyword[]>([]);
  const [loading, setLoading] = useState(false);
  const [inputText, setInputText] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);

  const fetchKeywords = async () => {
    try {
      setLoading(true);
      const data = await safeFetchJson<{ success: boolean; keywords: GraphDiscoveryKeyword[] }>(`/api/discovery/graph/keywords?search=${encodeURIComponent(searchTerm)}&status=${statusFilter}&runId=${activeRunId || ''}`);
      if (data?.success) {
        setKeywords(data.keywords || []);
      }
    } catch (e) {
      console.error('Error fetching graph keywords:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchKeywords();
  }, [searchTerm, statusFilter, activeRunId]);

  const handleAddKeywords = async () => {
    if (!inputText.trim()) return;

    try {
      setIsImporting(true);
      const data = await safeFetchJson<{ success: boolean; message?: string; count?: number; error?: string }>('/api/discovery/graph/keywords/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: inputText, runId: activeRunId }),
      });
      if (data?.success) {
        setImportNotice(data.message || `${data.count} keywords imported successfully.`);
        setInputText('');
        fetchKeywords();
        if (onKeywordsUpdated) onKeywordsUpdated();
      } else {
        alert(data?.error || 'Failed to add keywords');
      }
    } catch (err: any) {
      alert('Error adding keywords: ' + err.message);
    } finally {
      setIsImporting(false);
      setTimeout(() => setImportNotice(null), 5000);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = event.target?.result as string;
      if (!content) return;

      try {
        setIsImporting(true);
        const data = await safeFetchJson<{ success: boolean; message?: string; count?: number; error?: string }>('/api/discovery/graph/keywords/add', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rawText: content, runId: activeRunId }),
        });
        if (data?.success) {
          setImportNotice(data.message || `${data.count} keywords imported successfully from file.`);
          fetchKeywords();
          if (onKeywordsUpdated) onKeywordsUpdated();
        } else {
          alert(data?.error || 'Failed to import keywords');
        }
      } catch (err: any) {
        alert('File import error: ' + err.message);
      } finally {
        setIsImporting(false);
        e.target.value = '';
        setTimeout(() => setImportNotice(null), 5000);
      }
    };

    reader.readAsText(file);
  };

  const handleDeleteSelected = async () => {
    if (selectedIds.length === 0) return;
    if (!confirm(`Are you sure you want to delete ${selectedIds.length} keyword(s)?`)) return;

    try {
      const data = await safeFetchJson<{ success: boolean }>('/api/discovery/graph/keywords/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedIds }),
      });
      if (data?.success) {
        setSelectedIds([]);
        fetchKeywords();
        if (onKeywordsUpdated) onKeywordsUpdated();
      }
    } catch (e) {
      console.error('Delete error:', e);
    }
  };

  const handleClearAll = async () => {
    if (!confirm('Are you sure you want to CLEAR ALL Graph Discovery keywords? This action cannot be undone.')) return;

    try {
      const data = await safeFetchJson<{ success: boolean }>('/api/discovery/graph/keywords/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearAll: true }),
      });
      if (data?.success) {
        setSelectedIds([]);
        fetchKeywords();
        if (onKeywordsUpdated) onKeywordsUpdated();
      }
    } catch (e) {
      console.error('Clear all error:', e);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === keywords.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(keywords.map((k) => k.id));
    }
  };

  const renderStatusBadge = (status: string) => {
    switch (status) {
      case 'Completed':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <CheckCircle2 className="w-3 h-3" />
            Completed
          </span>
        );
      case 'Processing':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-400 border border-blue-500/20 animate-pulse">
            <Loader2 className="w-3 h-3 animate-spin" />
            Processing
          </span>
        );
      case 'Failed':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-400 border border-rose-500/20">
            <XCircle className="w-3 h-3" />
            Failed
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-zinc-800 text-zinc-400 border border-zinc-700">
            <Clock className="w-3 h-3" />
            Pending
          </span>
        );
    }
  };

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-6">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Key className="w-4 h-4 text-[#D1FF00]" />
            Graph Discovery Keyword Manager
          </h3>
          <p className="text-xs text-zinc-400">
            Isolated queue for Graph Discovery. Enter keywords manually or import CSV/TXT files.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white cursor-pointer transition-colors border border-zinc-700">
            <Upload className="w-3.5 h-3.5 text-[#D1FF00]" />
            <span>Import CSV / TXT</span>
            <input
              type="file"
              accept=".csv,.txt"
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>

          <button
            onClick={fetchKeywords}
            className="p-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg transition-colors border border-zinc-700"
            title="Refresh Keywords"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Confirmation Banner */}
      {importNotice && (
        <div className="flex items-center gap-2 px-4 py-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-xs font-medium text-emerald-400 animate-in fade-in duration-200">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>{importNotice}</span>
        </div>
      )}

      {/* Manual Add / Paste Box */}
      <div className="bg-zinc-950/60 border border-zinc-800 rounded-lg p-4 space-y-3">
        <label className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
          <Plus className="w-3.5 h-3.5 text-[#D1FF00]" />
          Add Keywords (Comma or Line separated)
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <textarea
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="e.g. AI video editing&#10;Premiere Pro tutorials&#10;Davinci Resolve color grading"
            rows={2}
            className="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#D1FF00] resize-none"
          />
          <button
            onClick={handleAddKeywords}
            disabled={!inputText.trim() || isImporting}
            className="px-5 py-2 bg-[#D1FF00] hover:bg-[#b8e600] disabled:opacity-50 text-black font-bold text-xs rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap self-stretch sm:self-auto"
          >
            {isImporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Plus className="w-3.5 h-3.5" />
            )}
            <span>Add Keywords</span>
          </button>
        </div>
      </div>

      {/* Search & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
        <div className="flex flex-1 items-center gap-2 max-w-md">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-zinc-500" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search graph keywords..."
              className="w-full pl-8 pr-3 py-1.5 bg-zinc-950 border border-zinc-800 rounded-lg text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#D1FF00]"
            />
          </div>

          <div className="flex items-center gap-1 bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1.5">
            <Filter className="w-3.5 h-3.5 text-zinc-500" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-transparent text-xs text-zinc-300 focus:outline-none cursor-pointer"
            >
              <option value="All" className="bg-zinc-900">All Status</option>
              <option value="Pending" className="bg-zinc-900">Pending</option>
              <option value="Processing" className="bg-zinc-900">Processing</option>
              <option value="Completed" className="bg-zinc-900">Completed</option>
              <option value="Failed" className="bg-zinc-900">Failed</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {selectedIds.length > 0 && (
            <button
              onClick={handleDeleteSelected}
              className="px-3 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Selected ({selectedIds.length})</span>
            </button>
          )}

          <button
            onClick={handleClearAll}
            disabled={keywords.length === 0}
            className="px-3 py-1.5 bg-zinc-800 hover:bg-rose-950 hover:text-rose-400 hover:border-rose-800 disabled:opacity-50 text-zinc-400 border border-zinc-700 rounded-lg text-xs font-semibold transition-colors"
          >
            Clear All
          </button>
        </div>
      </div>

      {/* Keywords Table */}
      <div className="border border-zinc-800 rounded-lg overflow-x-auto">
        <table className="w-full text-left text-xs text-zinc-300">
          <thead className="bg-zinc-950 text-zinc-400 font-semibold border-b border-zinc-800 uppercase tracking-wider">
            <tr>
              <th className="py-3 px-4 w-10">
                <input
                  type="checkbox"
                  checked={keywords.length > 0 && selectedIds.length === keywords.length}
                  onChange={toggleSelectAll}
                  className="rounded border-zinc-700 text-[#D1FF00] focus:ring-0 bg-zinc-900 cursor-pointer"
                />
              </th>
              <th className="py-3 px-4">Keyword</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4">Channels Found</th>
              <th className="py-3 px-4">Unique Channels</th>
              <th className="py-3 px-4">Created At</th>
              <th className="py-3 px-4">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60 bg-zinc-900/40">
            {keywords.length > 0 ? (
              keywords.map((kw) => (
                <tr key={kw.id} className="hover:bg-zinc-800/40 transition-colors">
                  <td className="py-3 px-4">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(kw.id)}
                      onChange={() => toggleSelect(kw.id)}
                      className="rounded border-zinc-700 text-[#D1FF00] focus:ring-0 bg-zinc-900 cursor-pointer"
                    />
                  </td>
                  <td className="py-3 px-4 font-medium text-white">
                    <div className="flex items-center gap-1.5">
                      <Key className="w-3.5 h-3.5 text-[#D1FF00]" />
                      <span>{kw.keyword}</span>
                    </div>
                    {kw.errorMessage && (
                      <p className="text-[11px] text-rose-400 mt-0.5">{kw.errorMessage}</p>
                    )}
                  </td>
                  <td className="py-3 px-4">{renderStatusBadge(kw.status)}</td>
                  <td className="py-3 px-4 font-mono">{kw.channelsFound || 0}</td>
                  <td className="py-3 px-4 font-mono font-bold text-[#D1FF00]">
                    {kw.uniqueChannelsFound || 0}
                  </td>
                  <td className="py-3 px-4 text-zinc-400 font-mono text-[11px]">
                    {new Date(kw.createdAt).toLocaleTimeString()}
                  </td>
                  <td className="py-3 px-4">
                    <a
                      href={`/api/discovery/graph/export?format=csv&keyword=${encodeURIComponent(kw.keyword)}`}
                      className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-[#D1FF00] transition-colors"
                      title="Export CSV for Keyword"
                    >
                      <Download className="w-3 h-3" />
                      Export
                    </a>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={7} className="py-8 text-center text-zinc-500 italic">
                  {loading ? 'Loading graph keywords...' : 'No Graph Discovery keywords added yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
