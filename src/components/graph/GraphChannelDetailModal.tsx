import React from 'react';
import { GraphDiscoveredChannel } from '../../types';
import { X, ExternalLink, Copy, Check, Mail, Globe, Users, Key, Calendar, Tag, Play } from 'lucide-react';

interface GraphChannelDetailModalProps {
  channel: GraphDiscoveredChannel | null;
  onClose: () => void;
  onFilterByKeyword?: (keyword: string) => void;
}

export const GraphChannelDetailModal: React.FC<GraphChannelDetailModalProps> = ({
  channel,
  onClose,
  onFilterByKeyword,
}) => {
  const [copied, setCopied] = React.useState(false);

  if (!channel) return null;

  const handleCopyUrl = () => {
    navigator.clipboard.writeText(channel.channelUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const formatNumber = (num?: number | null) => {
    if (num === undefined || num === null || isNaN(num)) return 'N/A';
    if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(1)}K`;
    return num.toLocaleString();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div
        className="relative w-full max-w-2xl bg-zinc-900 border border-zinc-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 bg-zinc-950/50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#D1FF00]/10 border border-[#D1FF00]/30 flex items-center justify-center text-[#D1FF00] font-bold text-lg">
              {channel.channelName.charAt(0).toUpperCase()}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold text-white">
                  {channel.channelName}
                </h3>
                {channel.internalChannelId && (
                  <span className="px-2 py-0.5 rounded bg-zinc-800 text-xs font-mono text-[#D1FF00] border border-zinc-700 font-bold">
                    {channel.internalChannelId}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 mt-0.5">
                {channel.handle && (
                  <p className="text-xs text-zinc-400 font-mono">{channel.handle}</p>
                )}
                {channel.youtubeChannelId && (
                  <p className="text-xs text-zinc-500 font-mono">UC ID: {channel.youtubeChannelId}</p>
                )}
              </div>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-zinc-400 hover:text-white hover:bg-zinc-800 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          {/* Main Info Grid */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div className="p-3 bg-zinc-950/60 border border-zinc-800 rounded-lg">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400 mb-1">
                <Users className="w-3.5 h-3.5 text-[#D1FF00]" />
                <span>Subscribers</span>
              </div>
              <p className="text-base font-semibold text-white">
                {formatNumber(channel.subscriberCount)}
              </p>
            </div>

            <div className="p-3 bg-zinc-950/60 border border-zinc-800 rounded-lg">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400 mb-1">
                <Globe className="w-3.5 h-3.5 text-blue-400" />
                <span>Country</span>
              </div>
              <p className="text-base font-semibold text-white">
                {channel.country || 'Unknown'}
              </p>
            </div>

            <div className="p-3 bg-zinc-950/60 border border-zinc-800 rounded-lg">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400 mb-1">
                <Mail className="w-3.5 h-3.5 text-emerald-400" />
                <span>Public Email</span>
              </div>
              <p className="text-sm font-medium text-white truncate">
                {channel.email || <span className="text-zinc-500 italic">None found</span>}
              </p>
            </div>

            <div className="p-3 bg-zinc-950/60 border border-zinc-800 rounded-lg">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400 mb-1">
                <Tag className="w-3.5 h-3.5 text-purple-400" />
                <span>Category</span>
              </div>
              <p className="text-sm font-semibold text-white truncate">
                {channel.category || 'General'}
              </p>
            </div>

            <div className="p-3 bg-zinc-950/60 border border-zinc-800 rounded-lg">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400 mb-1">
                <Globe className="w-3.5 h-3.5 text-amber-400" />
                <span>Language</span>
              </div>
              <p className="text-sm font-semibold text-white">
                {channel.language || 'English'}
              </p>
            </div>

            <div className="p-3 bg-zinc-950/60 border border-zinc-800 rounded-lg">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400 mb-1">
                <Calendar className="w-3.5 h-3.5 text-zinc-400" />
                <span>Discovered</span>
              </div>
              <p className="text-xs font-mono text-zinc-300">
                {new Date(channel.discoveredAt).toLocaleDateString()}
              </p>
            </div>
          </div>

          {/* Found From Keywords List */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-2">
              <Key className="w-3.5 h-3.5 text-[#D1FF00]" />
              <span>Found From Keywords ({channel.keywords?.length || 0})</span>
            </h4>
            <div className="flex flex-wrap gap-2">
              {channel.keywords && channel.keywords.length > 0 ? (
                channel.keywords.map((kw, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      if (onFilterByKeyword) onFilterByKeyword(kw);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-800/80 hover:bg-[#D1FF00]/20 hover:border-[#D1FF00]/40 border border-zinc-700 text-xs text-zinc-200 transition-colors"
                  >
                    <Key className="w-3 h-3 text-[#D1FF00]" />
                    <span>{kw}</span>
                  </button>
                ))
              ) : (
                <p className="text-xs text-zinc-500 italic">No keyword mapping recorded.</p>
              )}
            </div>
          </div>

          {/* Sample Video */}
          {channel.sampleVideoTitle && (
            <div className="p-4 bg-zinc-950/80 border border-zinc-800 rounded-lg space-y-2">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span className="flex items-center gap-1.5 text-[#D1FF00] font-semibold">
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Sample Discovered Video
                </span>
                {channel.sampleVideoUrl && (
                  <a
                    href={channel.sampleVideoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-[#D1FF00] hover:underline flex items-center gap-1"
                  >
                    Watch Video <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
              <p className="text-sm font-medium text-zinc-200">{channel.sampleVideoTitle}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-zinc-800 bg-zinc-950/50">
          <button
            onClick={handleCopyUrl}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 font-medium transition-colors"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'URL Copied!' : 'Copy Channel URL'}</span>
          </button>

          <a
            href={channel.channelUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#D1FF00] text-black font-semibold text-xs hover:bg-[#b8e600] transition-colors shadow-lg shadow-[#D1FF00]/10"
          >
            <span>Open YouTube Channel</span>
            <ExternalLink className="w-4 h-4" />
          </a>
        </div>
      </div>
    </div>
  );
};
