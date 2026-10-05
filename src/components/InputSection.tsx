import React, { useState } from 'react';
import { Search, Code, Sparkles, Youtube, Database, FileText, AlertCircle, Loader2, CheckCircle2, ArrowRight, User, Video } from 'lucide-react';
import { YouTubeVideo } from '../types';
import { parsePastedTextToVideos, parseRelativeDateToISO, formatViewCount, getViewTier, parseViewCount } from '../utils/youtubeParser';
import { SAMPLE_YOUTUBE_VIDEOS } from '../utils/sampleData';
import { safeFetchJson } from '../utils/api';

interface InputSectionProps {
  onAddVideos: (videos: YouTubeVideo[], replaceExisting?: boolean) => void;
}

export const InputSection: React.FC<InputSectionProps> = ({ onAddVideos }) => {
  const [activeTab, setActiveTab] = useState<'search' | 'paste' | 'sample'>('search');
  const [scrapeTarget, setScrapeTarget] = useState<'videos' | 'channels'>('videos');
  const [searchQuery, setSearchQuery] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Handle Search / Channel Fetch
  const handleFetchSearchOrChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;

    setIsLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      let targetFeedUrl = '';
      const query = searchQuery.trim();

      if (query.startsWith('@')) {
        targetFeedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${query}`;
      } else if (query.includes('youtube.com/channel/')) {
        const channelId = query.split('channel/')[1].split('/')[0];
        targetFeedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
      } else {
        targetFeedUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
      }

      const data = await safeFetchJson<{ content?: string; error?: string }>('/api/fetch-feed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUrl: targetFeedUrl }),
      });

      if (!data || data.error) {
        throw new Error(data?.error || 'Failed to fetch YouTube page server-side');
      }

      // Try Gemini smart extract or fallback heuristic parser
      await handleGeminiExtract(data.content || query);
    } catch (err: any) {
      console.error('Fetch error:', err);
      // Fallback: parse local query or sample match
      await handleGeminiExtract(searchQuery.trim());
    } finally {
      setIsLoading(false);
    }
  };

  // Handle Gemini Smart Extraction from Raw Text/HTML
  const handleGeminiExtract = async (overrideContent?: string) => {
    const textToProcess = overrideContent || pastedText || searchQuery;
    if (!textToProcess.trim()) {
      setErrorMsg('Please enter a search query, channel URL, or raw snippet first.');
      return;
    }

    setIsLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const data = await safeFetchJson<{ videos?: any[]; error?: string }>('/api/gemini-extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: textToProcess,
          mode: scrapeTarget,
        }),
      });

      if (data?.videos && Array.isArray(data.videos) && data.videos.length > 0) {
        const mappedVideos: YouTubeVideo[] = data.videos.map((v: any, index: number) => {
          const relativeDate = v.relativeDate || '2 weeks ago';
          const publishedDate = v.publishedDate && /^\d{4}-\d{2}-\d{2}$/.test(v.publishedDate)
            ? v.publishedDate
            : parseRelativeDateToISO(relativeDate);

          const views = typeof v.viewCount === 'number' ? v.viewCount : (parseViewCount(v.viewCountText) ?? 0);
          const channelName = v.channelName || v.title || 'YouTube Creator';
          const channelUrl = v.channelUrl || (v.channelName ? `https://www.youtube.com/results?search_query=${encodeURIComponent(v.channelName)}` : '');

          return {
            id: v.videoId || `ext_${Date.now()}_${index}`,
            url: v.url || v.sampleVideoUrl || channelUrl || `https://www.youtube.com/watch?v=${v.videoId || index}`,
            title: v.title || v.sampleVideoTitle || `${channelName} Official Video`,
            channelName,
            channelUrl,
            contactEmail: v.contactEmail || '',
            publishedDate,
            relativeDate,
            viewCount: views,
            formattedViews: formatViewCount(views),
            isLiveStream: !!v.isLiveStream,
            isShort: false,
            duration: v.duration || '12:00',
            thumbnailUrl: v.thumbnailUrl || `https://img.youtube.com/vi/${v.videoId || 'dQw4w9WgXcQ'}/hqdefault.jpg`,
            categoryTier: getViewTier(views),
            selected: true,
            niche: v.niche,
          };
        });

        onAddVideos(mappedVideos, false);
        setSuccessMsg(
          scrapeTarget === 'channels'
            ? `✨ Gemini AI successfully scraped ${mappedVideos.length} Channel Creator leads!`
            : `✨ Gemini AI successfully extracted ${mappedVideos.length} structured video links!`
        );
        setPastedText('');
      } else {
        // Fallback to local heuristic extractor
        const localExtracted = parsePastedTextToVideos(textToProcess);
        if (localExtracted.length > 0) {
          onAddVideos(localExtracted, false);
          setSuccessMsg(`Extracted ${localExtracted.length} YouTube URLs using pattern parser.`);
        } else {
          setErrorMsg('No YouTube content found in the provided query/text.');
        }
      }
    } catch (err: any) {
      console.error('Gemini extract error:', err);
      // Heuristic fallback
      const localExtracted = parsePastedTextToVideos(textToProcess);
      if (localExtracted.length > 0) {
        onAddVideos(localExtracted, false);
        setSuccessMsg(`Extracted ${localExtracted.length} YouTube URLs using fallback parser.`);
      } else {
        setErrorMsg('Failed to process request. Make sure it contains a valid topic or YouTube links.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="bg-[#0A0A0A] border border-white/10 rounded-sm shadow-2xl overflow-hidden text-white mb-6">
      {/* Tabs Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-white/10 bg-black p-1 gap-2">
        <div className="flex flex-1 items-center space-x-1">
          <button
            onClick={() => setActiveTab('search')}
            className={`flex-1 sm:flex-none px-4 py-2.5 text-xs font-mono font-bold uppercase tracking-wider transition-all flex items-center justify-center space-x-2 rounded-sm ${
              activeTab === 'search'
                ? 'bg-[#D1FF00] text-black shadow-sm'
                : 'text-white/50 hover:text-white hover:bg-white/5'
            }`}
          >
            <Search className="w-4 h-4" />
            <span>Live Search & Channel</span>
          </button>

          <button
            onClick={() => setActiveTab('paste')}
            className={`flex-1 sm:flex-none px-4 py-2.5 text-xs font-mono font-bold uppercase tracking-wider transition-all flex items-center justify-center space-x-2 rounded-sm ${
              activeTab === 'paste'
                ? 'bg-[#D1FF00] text-black shadow-sm'
                : 'text-white/50 hover:text-white hover:bg-white/5'
            }`}
          >
            <Code className="w-4 h-4" />
            <span>HTML Paste & AI Extract</span>
          </button>

          <button
            onClick={() => setActiveTab('sample')}
            className={`flex-1 sm:flex-none px-4 py-2.5 text-xs font-mono font-bold uppercase tracking-wider transition-all flex items-center justify-center space-x-2 rounded-sm ${
              activeTab === 'sample'
                ? 'bg-[#D1FF00] text-black shadow-sm'
                : 'text-white/50 hover:text-white hover:bg-white/5'
            }`}
          >
            <Database className="w-4 h-4" />
            <span>Demo Datasets</span>
          </button>
        </div>

        <div className="px-3 py-1 flex items-center space-x-2 shrink-0">
          <span className="px-2 py-0.5 text-[10px] font-mono font-extrabold uppercase bg-[#D1FF00]/10 text-[#D1FF00] border border-[#D1FF00]/40 rounded-xs flex items-center space-x-1">
            <span className="w-2 h-2 rounded-full bg-[#D1FF00] animate-pulse" />
            <span>♾️ UNCAPPED EXTRACTION ACTIVE</span>
          </span>
        </div>
      </div>

      {/* Tab Content */}
      <div className="p-5">
        {/* Scrape Target Selection Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-white/10">
          <div className="flex items-center space-x-2">
            <span className="text-[11px] font-mono font-bold uppercase text-white/50 tracking-wider">
              Scrape Target Mode:
            </span>
            <div className="flex items-center space-x-1 bg-[#111] p-1 rounded-sm border border-white/10">
              <button
                type="button"
                onClick={() => setScrapeTarget('videos')}
                className={`px-3 py-1 text-[11px] font-mono font-bold uppercase rounded-xs transition-all flex items-center space-x-1.5 ${
                  scrapeTarget === 'videos'
                    ? 'bg-[#D1FF00] text-black shadow-sm'
                    : 'text-white/60 hover:text-white hover:bg-white/5'
                }`}
              >
                <Video className="w-3.5 h-3.5" />
                <span>🎬 Videos</span>
              </button>
              <button
                type="button"
                onClick={() => setScrapeTarget('channels')}
                className={`px-3 py-1 text-[11px] font-mono font-bold uppercase rounded-xs transition-all flex items-center space-x-1.5 ${
                  scrapeTarget === 'channels'
                    ? 'bg-[#D1FF00] text-black shadow-sm'
                    : 'text-white/60 hover:text-white hover:bg-white/5'
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>👤 Channel Creators</span>
              </button>
            </div>
          </div>

          <span className="text-[10px] font-mono text-white/40">
            {scrapeTarget === 'channels'
              ? 'Extracts YouTube Creator profiles, handles, emails & sub tiers'
              : 'Extracts video watch URLs, views, upload dates & creator names'}
          </span>
        </div>

        {/* Tab 1: Live Search / Channel */}
        {activeTab === 'search' && (
          <form onSubmit={handleFetchSearchOrChannel} className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-white/40">
                  <Youtube className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    scrapeTarget === 'channels'
                      ? 'Enter channel handle (@mkbhd), channel link, or niche topic (e.g. Finance YouTubers)...'
                      : 'Enter channel handle (@mkbhd, @fireship) or topic (AI tools 2026)...'
                  }
                  className="w-full pl-10 pr-4 py-2.5 bg-[#111] border border-white/10 focus:border-[#D1FF00] rounded-sm text-xs font-mono text-white placeholder-white/30 transition-all outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={isLoading || !searchQuery.trim()}
                className="px-6 py-2.5 bg-[#D1FF00] hover:bg-white disabled:opacity-50 text-black font-bold uppercase tracking-wider text-xs rounded-sm transition-all flex items-center justify-center space-x-2 min-w-[150px]"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Scraping...</span>
                  </>
                ) : (
                  <>
                    {scrapeTarget === 'channels' ? <User className="w-4 h-4" /> : <Search className="w-4 h-4" />}
                    <span>{scrapeTarget === 'channels' ? 'Scrape Channels' : 'Fetch Videos'}</span>
                  </>
                )}
              </button>
            </div>
            <p className="text-[11px] font-mono text-white/40 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#D1FF00]" />
              {scrapeTarget === 'channels'
                ? 'Extracts channel names, handles, business emails, subscriber tiers, and top videos.'
                : 'Supports channel feeds, search queries, or direct channel handle URLs.'}
            </p>
          </form>
        )}

        {/* Tab 2: Raw HTML / Text Paste & Gemini AI Extractor */}
        {activeTab === 'paste' && (
          <div className="space-y-3">
            <div className="relative">
              <textarea
                rows={4}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste raw YouTube search page HTML, inspect element code, or list of video URLs here..."
                className="w-full p-3 bg-[#111] border border-white/10 focus:border-[#D1FF00] rounded-sm text-xs font-mono text-white placeholder-white/30 outline-none resize-y"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] font-mono text-white/40 flex items-center gap-1">
                <FileText className="w-3.5 h-3.5 text-white/60" />
                Gemini AI will automatically extract title, view count, channel name, and dates.
              </p>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => handleGeminiExtract()}
                  disabled={isLoading || !pastedText.trim()}
                  className="px-4 py-2 bg-[#D1FF00] hover:bg-white disabled:opacity-50 text-black font-bold uppercase tracking-wider text-xs rounded-sm transition-all flex items-center space-x-2"
                >
                  {isLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>Gemini AI Smart Extract</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const localVideos = parsePastedTextToVideos(pastedText);
                    if (localVideos.length > 0) {
                      onAddVideos(localVideos, false);
                      setSuccessMsg(`Extracted ${localVideos.length} URLs locally!`);
                      setPastedText('');
                    } else {
                      setErrorMsg('No valid YouTube URLs found.');
                    }
                  }}
                  disabled={!pastedText.trim()}
                  className="px-3 py-2 bg-[#111] hover:bg-white/10 text-white font-mono text-xs uppercase tracking-wider rounded-sm border border-white/10 transition-all flex items-center space-x-1.5"
                >
                  <span>Regex Link Extract</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: Pre-loaded Demo Datasets */}
        {activeTab === 'sample' && (
          <div className="space-y-3">
            <p className="text-xs font-mono text-white/60">
              Load ready-to-test dataset containing real YouTube creators (MKBHD, Veritasium, Fireship, Lex Fridman, etc.) with view counts, 2-month publication dates, duplicate channels, and live streams.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  onAddVideos(SAMPLE_YOUTUBE_VIDEOS, true);
                  setSuccessMsg(`Loaded full sample dataset (${SAMPLE_YOUTUBE_VIDEOS.length} videos)`);
                }}
                className="px-4 py-2.5 bg-[#D1FF00] hover:bg-white text-black text-xs font-bold uppercase tracking-wider rounded-sm flex items-center space-x-2 transition-colors"
              >
                <Database className="w-4 h-4" />
                <span>Load Complete Sample Dataset ({SAMPLE_YOUTUBE_VIDEOS.length} Videos)</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Notifications */}
        {errorMsg && (
          <div className="mt-3 p-3 bg-red-950/60 border border-red-800 rounded-sm text-xs font-mono text-red-200 flex items-start space-x-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <div>{errorMsg}</div>
          </div>
        )}

        {successMsg && (
          <div className="mt-3 p-3 bg-[#D1FF00]/10 border border-[#D1FF00]/30 rounded-sm text-xs font-mono text-[#D1FF00] flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-[#D1FF00] shrink-0" />
            <div>{successMsg}</div>
          </div>
        )}
      </div>
    </div>
  );
};
