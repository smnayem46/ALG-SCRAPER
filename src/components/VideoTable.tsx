import React, { useState } from 'react';
import { ExternalLink, Copy, Check, Trash2, ShieldAlert, Sparkles, Youtube, ArrowUpDown, Clock, Eye, Video, Mail } from 'lucide-react';
import { YouTubeVideo, ViewTierId } from '../types';
import { VIEW_TIERS, formatViewCount } from '../utils/youtubeParser';

interface VideoTableProps {
  videos: YouTubeVideo[];
  onToggleSelectVideo: (id: string) => void;
  onRemoveVideo: (id: string) => void;
  uniqueChannelEnabled: boolean;
  searchKeyword?: string;
}

const HighlightText: React.FC<{ text: string; highlight?: string }> = ({ text, highlight }) => {
  if (!highlight || !highlight.trim()) {
    return <>{text}</>;
  }

  const query = highlight.trim();
  const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escapedQuery})`, 'gi');
  const parts = text.split(regex);

  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === query.toLowerCase() ? (
          <mark key={i} className="bg-[#D1FF00] text-black font-extrabold px-0.5 rounded-2xs">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
};

export const VideoTable: React.FC<VideoTableProps> = ({
  videos,
  onToggleSelectVideo,
  onRemoveVideo,
  uniqueChannelEnabled,
  searchKeyword,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sortField, setSortField] = useState<'views' | 'date' | 'title' | 'channel'>('views');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Copy single link
  const handleCopySingle = (id: string, url: string) => {
    navigator.clipboard.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  // Sorting
  const toggleSort = (field: 'views' | 'date' | 'title' | 'channel') => {
    if (sortField === field) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const sortedVideos = [...videos].sort((a, b) => {
    let comp = 0;
    if (sortField === 'views') {
      comp = a.viewCount - b.viewCount;
    } else if (sortField === 'date') {
      comp = new Date(a.publishedDate).getTime() - new Date(b.publishedDate).getTime();
    } else if (sortField === 'title') {
      comp = a.title.localeCompare(b.title);
    } else if (sortField === 'channel') {
      comp = a.channelName.localeCompare(b.channelName);
    }
    return sortDir === 'asc' ? comp : -comp;
  });

  const getTierBadge = (tierId: ViewTierId) => {
    const tier = VIEW_TIERS.find((t) => t.id === tierId) || VIEW_TIERS[3];
    return (
      <span className={`px-2 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wider rounded-sm border ${tier.badgeBg} ${tier.badgeText} ${tier.badgeBorder}`}>
        {tier.label.split(' ')[0]} {tier.label.split(' ')[1]}
      </span>
    );
  };

  if (videos.length === 0) {
    return (
      <div className="bg-[#0A0A0A] border border-white/10 rounded-sm p-12 text-center text-white/40 space-y-3 font-mono">
        <div className="w-12 h-12 bg-[#111] border border-white/10 rounded-sm flex items-center justify-center mx-auto text-white/40">
          <Youtube className="w-6 h-6" />
        </div>
        <h3 className="text-sm font-bold uppercase tracking-wider text-white">No Videos Matching Filters</h3>
        <p className="text-xs text-white/40 max-w-md mx-auto">
          Expand date range, adjust view tier filters, or load sample dataset above.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-[#0A0A0A] border border-white/10 rounded-sm overflow-hidden shadow-2xl text-white mb-6 font-mono">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="bg-black border-b border-white/10 text-white/50 uppercase tracking-widest text-[10px] font-bold">
              <th className="p-3.5 w-10 text-center">#</th>
              <th className="p-3.5 min-w-[280px] cursor-pointer hover:text-white" onClick={() => toggleSort('title')}>
                <div className="flex items-center space-x-1">
                  <span>Video Title & Link</span>
                  <ArrowUpDown className="w-3 h-3 text-[#D1FF00]" />
                </div>
              </th>
              <th className="p-3.5 min-w-[150px] cursor-pointer hover:text-white" onClick={() => toggleSort('channel')}>
                <div className="flex items-center space-x-1">
                  <span>Channel Name</span>
                  <ArrowUpDown className="w-3 h-3 text-[#D1FF00]" />
                </div>
              </th>
              <th className="p-3.5 min-w-[130px] cursor-pointer hover:text-white" onClick={() => toggleSort('views')}>
                <div className="flex items-center space-x-1">
                  <Eye className="w-3 h-3 text-[#D1FF00]" />
                  <span>Views & Category</span>
                  <ArrowUpDown className="w-3 h-3 text-[#D1FF00]" />
                </div>
              </th>
              <th className="p-3.5 min-w-[130px] cursor-pointer hover:text-white" onClick={() => toggleSort('date')}>
                <div className="flex items-center space-x-1">
                  <Clock className="w-3 h-3 text-[#D1FF00]" />
                  <span>Upload Date</span>
                  <ArrowUpDown className="w-3 h-3 text-[#D1FF00]" />
                </div>
              </th>
              <th className="p-3.5 min-w-[80px]">Format</th>
              <th className="p-3.5 text-right w-28">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {sortedVideos.map((video, idx) => (
              <tr
                key={video.id}
                className={`hover:bg-white/5 transition-colors ${
                  video.selected ? 'bg-white/10' : ''
                }`}
              >
                {/* Select Checkbox */}
                <td className="p-3.5 text-center">
                  <input
                    type="checkbox"
                    checked={video.selected}
                    onChange={() => onToggleSelectVideo(video.id)}
                    className="rounded-sm accent-[#D1FF00] cursor-pointer"
                  />
                </td>

                {/* Thumbnail & Title */}
                <td className="p-3.5">
                  <div className="flex items-start space-x-3">
                    <div className="relative shrink-0 w-24 h-14 bg-black rounded-sm overflow-hidden border border-white/10 group">
                      <img
                        src={video.thumbnailUrl}
                        alt={video.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        onError={(e) => {
                          (e.target as HTMLElement).style.display = 'none';
                        }}
                      />
                      <span className="absolute bottom-1 right-1 bg-black/90 text-[#D1FF00] text-[9px] px-1 py-0.2 rounded-sm font-mono font-bold">
                        {video.duration || '10:00'}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <a
                        href={video.url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-bold text-white hover:text-[#D1FF00] line-clamp-2 transition-colors flex items-center space-x-1"
                      >
                        <span>
                          <HighlightText text={video.title} highlight={searchKeyword} />
                        </span>
                        <ExternalLink className="w-3 h-3 text-white/40 shrink-0 inline ml-1" />
                      </a>
                      <div className="flex items-center space-x-2 text-[10px] text-white/40 font-mono">
                        <span>ID: <HighlightText text={video.id} highlight={searchKeyword} /></span>
                        {video.niche && (
                          <span className="px-1.5 py-0.2 bg-[#D1FF00]/10 border border-[#D1FF00]/30 text-[#D1FF00] text-[9px] uppercase font-bold rounded-2xs">
                            <HighlightText text={video.niche} highlight={searchKeyword} />
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </td>

                {/* Channel Name */}
                <td className="p-3.5 font-medium text-white">
                  <div className="space-y-0.5">
                    <div className="text-white font-bold flex items-center space-x-1.5">
                      <HighlightText text={video.channelName} highlight={searchKeyword} />
                      {video.subscribers && (
                        <span className="text-[9px] px-1 py-0.2 bg-white/10 text-white/70 rounded-2xs font-mono">
                          {video.subscribers}
                        </span>
                      )}
                    </div>
                    {video.contactEmail && (
                      <div className="text-[10px] text-[#D1FF00] font-mono flex items-center space-x-1">
                        <Mail className="w-3 h-3 text-[#D1FF00] shrink-0" />
                        <span className="truncate max-w-[160px]">{video.contactEmail}</span>
                      </div>
                    )}
                    {uniqueChannelEnabled && (
                      <span className="inline-block text-[9px] bg-white/10 text-white/80 border border-white/20 px-1.5 py-0.2 rounded-sm uppercase tracking-wider font-mono">
                        1 Channel / Unique
                      </span>
                    )}
                  </div>
                </td>

                {/* View Count & Category Tier */}
                <td className="p-3.5">
                  <div className="space-y-1">
                    <div className="font-bold text-white tracking-tight">{video.formattedViews}</div>
                    <div>{getTierBadge(video.categoryTier)}</div>
                  </div>
                </td>

                {/* Published Date */}
                <td className="p-3.5">
                  <div className="space-y-0.5">
                    <div className="text-white font-medium">{video.publishedDate}</div>
                    <div className="text-[10px] text-white/40">{video.relativeDate}</div>
                  </div>
                </td>

                {/* Live Stream / Format Status */}
                <td className="p-3.5">
                  {video.isLiveStream ? (
                    <span className="inline-flex items-center space-x-1 text-[10px] bg-red-950 text-red-400 border border-red-800 px-2 py-0.5 rounded-sm font-bold uppercase tracking-wider">
                      <Video className="w-3 h-3 text-red-400" />
                      <span>Live</span>
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono text-white/40 bg-black px-2 py-0.5 rounded-sm border border-white/10 uppercase tracking-wider">
                      Video
                    </span>
                  )}
                </td>

                {/* Row Actions */}
                <td className="p-3.5 text-right">
                  <div className="flex items-center justify-end space-x-1">
                    <a
                      href={video.url}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1.5 bg-[#111] hover:bg-white/10 border border-white/10 text-white rounded-sm transition-colors"
                      title="Open in new tab"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>

                    <button
                      onClick={() => handleCopySingle(video.id, video.url)}
                      className="p-1.5 bg-[#111] hover:bg-white/10 border border-white/10 text-white rounded-sm transition-colors"
                      title="Copy URL"
                    >
                      {copiedId === video.id ? (
                        <Check className="w-3.5 h-3.5 text-[#D1FF00]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      onClick={() => onRemoveVideo(video.id)}
                      className="p-1.5 bg-[#111] hover:bg-red-950 border border-white/10 text-white/50 hover:text-red-400 rounded-sm transition-colors"
                      title="Remove from list"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </td>

              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
