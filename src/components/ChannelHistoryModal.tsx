import React, { useState } from 'react';
import {
  History,
  Trash2,
  X,
  Search,
  Download,
  Plus,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Users,
  ExternalLink,
} from 'lucide-react';
import {
  getRememberedChannels,
  clearRememberedChannelsHistory,
  addChannelsToMemory,
  RememberedChannel,
} from '../utils/sessionStorage';

interface ChannelHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onHistoryUpdated: () => void;
}

export const ChannelHistoryModal: React.FC<ChannelHistoryModalProps> = ({
  isOpen,
  onClose,
  onHistoryUpdated,
}) => {
  if (!isOpen) return null;

  const [channels, setChannels] = useState<RememberedChannel[]>(() => getRememberedChannels());
  const [search, setSearch] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const filteredChannels = channels.filter((c) => {
    const q = search.toLowerCase().trim();
    if (!q) return true;
    return (
      c.channelName.toLowerCase().includes(q) ||
      (c.channelUrl && c.channelUrl.toLowerCase().includes(q))
    );
  });

  const handleClearAll = () => {
    if (confirm('Are you sure you want to clear all remembered scraped channels history?')) {
      clearRememberedChannelsHistory();
      setChannels([]);
      onHistoryUpdated();
      setSuccessNotice('Cleared all remembered channels history.');
      setTimeout(() => setSuccessNotice(null), 3000);
    }
  };

  const handleAddManual = () => {
    if (!manualInput.trim()) return;
    const lines = manualInput.split(/[\r\n,]+/);
    const toAdd = lines
      .map((l) => l.trim())
      .filter(Boolean)
      .map((item) => ({
        channelName: item.startsWith('@') ? item : item.replace(/https?:\/\/(www\.)?youtube\.com\//, ''),
        channelUrl: item.includes('youtube.com') ? item : item.startsWith('@') ? `https://www.youtube.com/${item}` : undefined,
      }));

    const res = addChannelsToMemory(toAdd);
    setChannels(getRememberedChannels());
    setManualInput('');
    onHistoryUpdated();
    setSuccessNotice(`Added ${res.addedCount} new channels to history memory (Total: ${res.totalCount}).`);
    setTimeout(() => setSuccessNotice(null), 3000);
  };

  const handleExportCsv = () => {
    if (channels.length === 0) return;
    const header = 'Channel Name,Channel URL,Added Date\n';
    const body = channels
      .map((c) => `"${c.channelName.replace(/"/g, '""')}","${c.channelUrl || ''}","${c.addedAt}"`)
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `remembered_scraped_channels_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-[#0A0A0A] border border-[#D1FF00]/40 rounded-sm w-full max-w-3xl max-h-[90vh] flex flex-col text-white shadow-2xl font-mono overflow-hidden">
        
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between bg-[#0F0F0F]">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 bg-[#D1FF00]/10 border border-[#D1FF00]/30 text-[#D1FF00] rounded-xs">
              <History className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-white">
                  Remembered Scraped Channels Memory
                </h3>
                <span className="text-xs px-2 py-0.5 bg-[#D1FF00] text-black font-extrabold rounded-2xs">
                  {channels.length} STORED
                </span>
              </div>
              <p className="text-[11px] text-white/50 mt-0.5">
                Automatically prevents scraping or generating duplicate creator channels across all sessions.
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 text-white/50 hover:text-white bg-black hover:bg-white/10 border border-white/10 rounded-xs transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Notice Bar */}
        {successNotice && (
          <div className="bg-[#D1FF00]/10 border-b border-[#D1FF00]/30 px-5 py-2 text-xs text-[#D1FF00] flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successNotice}</span>
          </div>
        )}

        {/* Content Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          
          {/* Quick Add Manual Channels to Memory */}
          <div className="bg-[#111] border border-white/10 rounded-xs p-3 space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-white flex items-center space-x-1.5">
              <Plus className="w-3.5 h-3.5 text-[#D1FF00]" />
              <span>Manually Add Channel Handles or URLs to Exclude Memory</span>
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="e.g. @MrBeast, https://youtube.com/@mkbhd, Veritasium"
                className="flex-1 bg-black border border-white/10 px-3 py-1.5 text-xs text-white placeholder-white/30 rounded-2xs outline-none focus:border-[#D1FF00]"
              />
              <button
                onClick={handleAddManual}
                className="px-3 py-1.5 bg-[#D1FF00] hover:bg-white text-black font-bold text-xs uppercase tracking-wider rounded-2xs transition-colors shrink-0"
              >
                Add To Memory
              </button>
            </div>
          </div>

          {/* Search & Action Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-white/40" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search remembered channels..."
                className="w-full pl-9 pr-3 py-1.5 bg-[#111] border border-white/10 text-xs text-white placeholder-white/30 rounded-2xs outline-none focus:border-[#D1FF00]"
              />
            </div>

            <div className="flex items-center space-x-2 shrink-0">
              <button
                onClick={handleExportCsv}
                disabled={channels.length === 0}
                className="px-3 py-1.5 bg-white/10 hover:bg-white hover:text-black border border-white/20 text-white text-xs font-bold uppercase rounded-2xs transition-colors flex items-center space-x-1.5 disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5 text-[#D1FF00]" />
                <span>Export CSV</span>
              </button>

              <button
                onClick={handleClearAll}
                disabled={channels.length === 0}
                className="px-3 py-1.5 bg-red-950/40 hover:bg-red-900 border border-red-800 text-red-300 text-xs font-bold uppercase rounded-2xs transition-colors flex items-center space-x-1.5 disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Memory</span>
              </button>
            </div>
          </div>

          {/* Table List */}
          <div className="border border-white/10 rounded-xs overflow-hidden max-h-80 overflow-y-auto bg-black">
            {filteredChannels.length === 0 ? (
              <div className="p-8 text-center text-xs text-white/40 space-y-2">
                <Users className="w-8 h-8 mx-auto text-white/20" />
                <p>
                  {channels.length === 0
                    ? 'No channel history recorded yet. As you scrape videos or import leads, channels are saved here automatically.'
                    : 'No channel matches your search.'}
                </p>
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-[#141414] border-b border-white/10 text-white/50 text-[10px] uppercase font-bold sticky top-0">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Channel Name</th>
                    <th className="px-3 py-2">Channel URL / Handle</th>
                    <th className="px-3 py-2 text-right">Added Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {filteredChannels.map((c, i) => (
                    <tr key={i} className="hover:bg-white/5 transition-colors">
                      <td className="px-3 py-2 text-white/30 text-[10px]">{i + 1}</td>
                      <td className="px-3 py-2 font-bold text-white">{c.channelName}</td>
                      <td className="px-3 py-2 text-white/60">
                        {c.channelUrl ? (
                          <a
                            href={c.channelUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[#D1FF00] hover:underline inline-flex items-center space-x-1"
                          >
                            <span className="truncate max-w-[200px]">{c.channelUrl}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ) : (
                          <span className="text-white/30">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right text-white/40 text-[10px]">
                        {new Date(c.addedAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/10 bg-[#0F0F0F] flex items-center justify-between text-xs text-white/50">
          <div className="flex items-center space-x-1 text-[#D1FF00]">
            <ShieldCheck className="w-4 h-4" />
            <span>Active Deduplication Memory</span>
          </div>

          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-[#D1FF00] hover:bg-white text-black font-bold uppercase rounded-2xs transition-colors text-xs"
          >
            Close Window
          </button>
        </div>

      </div>
    </div>
  );
};
