import React, { useState } from 'react';
import {
  Users,
  Upload,
  Sparkles,
  FileSpreadsheet,
  Check,
  Search,
  Trash2,
  ExternalLink,
  Plus,
  Loader2,
  AlertCircle,
  ShieldCheck,
  Table,
  Tag,
  Mail,
  Download,
} from 'lucide-react';
import { YouTubeVideo, ImportedChannel, SimilarChannel } from '../types';
import { getAccessToken, googleSignIn } from '../lib/googleAuth';
import { createGoogleSheetWithVideos } from '../services/googleSheetsService';
import { ALL_NICHE_NAMES, getSubNichesForNiche } from '../constants/niches';
import { safeFetchJson } from '../utils/api';
import {
  getRememberedChannels,
  isChannelInMemory,
  getRememberedChannelKeysSet,
  getChannelTokens,
  addChannelsToMemory,
} from '../utils/sessionStorage';

export const NICHES_LIST = ALL_NICHE_NAMES;

interface SimilarChannelFinderProps {
  scrapedVideos: YouTubeVideo[];
  onAddSampleVideos: (newVideos: YouTubeVideo[]) => void;
  selectedNiche: string;
  onSelectNiche: (niche: string) => void;
}

export const SimilarChannelFinder: React.FC<SimilarChannelFinderProps> = ({
  scrapedVideos,
  onAddSampleVideos,
  selectedNiche,
  onSelectNiche,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importedChannels, setImportedChannels] = useState<ImportedChannel[]>([]);
  const [targetNiche, setTargetNiche] = useState<string>('AI & Tech');
  const [subNicheInput, setSubNicheInput] = useState<string>('');
  const [batchSize, setBatchSize] = useState<number>(50);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isAutoFetching, setIsAutoFetching] = useState(false);
  const [similarChannels, setSimilarChannels] = useState<SimilarChannel[]>([]);
  const [isExportingSheet, setIsExportingSheet] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [exportedSheetUrl, setExportedSheetUrl] = useState<string | null>(null);
  const [copiedTsv, setCopiedTsv] = useState(false);

  // Dynamically generated sub-niche suggestion pills based on selected targetNiche
  const subNichePresets = getSubNichesForNiche(targetNiche);

  // Parse raw pasted CSV / Sheets text into structured channels
  const handleParseImportText = () => {
    if (!importText.trim()) return;

    const lines = importText.split(/[\r\n]+/);
    const parsedList: ImportedChannel[] = [];
    const seenLinks = new Set<string>();

    for (const line of lines) {
      if (!line.trim()) continue;
      // Split by tab or comma
      const parts = line.includes('\t') ? line.split('\t') : line.split(',');
      const col0 = (parts[0] || '').trim().replace(/^"/, '').replace(/"$/, '');
      const col1 = (parts[1] || '').trim().replace(/^"/, '').replace(/"$/, '');
      const col2 = (parts[2] || '').trim().replace(/^"/, '').replace(/"$/, '');

      // Identify channel URL or handle
      let channelUrl = '';
      let channelName = '';
      let email = '';

      if (col0.includes('youtube.com') || col0.includes('youtu.be') || col0.startsWith('@')) {
        channelUrl = col0.startsWith('@') ? `https://www.youtube.com/${col0}` : col0;
        channelName = col1 || col0.replace(/https?:\/\/(www\.)?youtube\.com\/(@)?/, '');
        email = col2.includes('@') ? col2 : '';
      } else if (col1.includes('youtube.com') || col1.includes('youtu.be') || col1.startsWith('@')) {
        channelUrl = col1.startsWith('@') ? `https://www.youtube.com/${col1}` : col1;
        channelName = col0 || 'YouTube Channel';
        email = col2.includes('@') ? col2 : '';
      } else {
        channelName = col0;
        channelUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(col0)}`;
        email = col1.includes('@') ? col1 : col2.includes('@') ? col2 : '';
      }

      const key = channelUrl.toLowerCase();
      if (!seenLinks.has(key) && channelName) {
        seenLinks.add(key);
        parsedList.push({
          id: `imp_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
          channelName,
          channelUrl,
          email,
          rawTextRow: line,
        });
      }
    }

    // Merge with existing while avoiding duplicates
    setImportedChannels((prev) => {
      const existing = new Set(prev.map((c) => c.channelUrl.toLowerCase()));
      const uniqueNew = parsedList.filter((c) => !existing.has(c.channelUrl.toLowerCase()));
      return [...prev, ...uniqueNew];
    });

    setImportText('');
  };

  // Import seed channels directly from current scraped table
  const handleImportFromCurrentScraped = () => {
    const scrapedMap = new Map<string, string>(); // name -> url
    for (const v of scrapedVideos) {
      const name = v.channelName;
      const url = v.channelUrl || `https://www.youtube.com/results?search_query=${encodeURIComponent(v.channelName)}`;
      if (!scrapedMap.has(name.toLowerCase())) {
        scrapedMap.set(name.toLowerCase(), url);
      }
    }

    const newChannels: ImportedChannel[] = [];
    const existing = new Set(importedChannels.map((c) => c.channelUrl.toLowerCase()));

    for (const [nameKey, url] of scrapedMap.entries()) {
      if (!existing.has(url.toLowerCase())) {
        const originalName = scrapedVideos.find((v) => v.channelName.toLowerCase() === nameKey)?.channelName || nameKey;
        newChannels.push({
          id: `scraped_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
          channelName: originalName,
          channelUrl: url,
        });
      }
    }

    setImportedChannels((prev) => [...prev, ...newChannels]);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      const content = evt.target?.result as string;
      if (content) {
        setImportText(content);
      }
    };
    reader.readAsText(file);
  };

  const handleRemoveImported = (id: string) => {
    setImportedChannels((prev) => prev.filter((c) => c.id !== id));
  };

  const handleClearAllSeeds = () => {
    setImportedChannels([]);
    setSimilarChannels([]);
  };

  // Execute Similar Channel Discovery (supports fresh fetch or infinite append)
  const handleFindSimilar = async (isAppend: boolean = false) => {
    if (isAppend) {
      setIsLoadingMore(true);
    } else {
      setIsLoading(true);
      setCurrentPage(1);
    }
    setExportNotice(null);

    const nextPage = isAppend ? currentPage + 1 : 1;

    // Build list of ALL channels to strictly EXCLUDE (seeds + scraped + remembered history + already found similar)
    const rememberedHistory = getRememberedChannels();

    const excludedList: string[] = Array.from(
      new Set([
        ...importedChannels.map((c) => c.channelName),
        ...importedChannels.map((c) => c.channelUrl),
        ...importedChannels.map((c) => c.email || ''),
        ...scrapedVideos.map((v) => v.channelName),
        ...scrapedVideos.map((v) => v.channelUrl || ''),
        ...scrapedVideos.map((v) => v.contactEmail || ''),
        ...rememberedHistory.map((c) => c.channelName),
        ...rememberedHistory.map((c) => c.channelUrl || ''),
        ...(isAppend ? similarChannels.map((c) => c.channelName) : []),
        ...(isAppend ? similarChannels.map((c) => c.channelUrl) : []),
        ...(isAppend ? similarChannels.map((c) => c.contactEmail || '') : []),
      ].filter(Boolean))
    );

    // Build client-side token exclusion set for secondary verification
    const clientExcludedTokens = new Set<string>();
    const clientExcludedSources = [
      ...importedChannels,
      ...scrapedVideos,
      ...rememberedHistory,
      ...(isAppend ? similarChannels : []),
    ];

    for (const src of clientExcludedSources) {
      const tokens = getChannelTokens(src as any);
      for (const t of tokens) {
        clientExcludedTokens.add(t);
      }
    }

    try {
      const data = await safeFetchJson<{ success: boolean; channels?: SimilarChannel[]; error?: string }>('/api/find-similar-channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seedChannels: importedChannels,
          excludedChannels: excludedList,
          targetNiche: targetNiche === 'All' ? '' : targetNiche,
          subNiche: subNicheInput.trim(),
          batchSize: batchSize,
          page: nextPage,
        }),
      });

      if (data?.success && Array.isArray(data.channels)) {
        const startIdx = isAppend ? similarChannels.length : 0;
        
        // Strict client-side deduplication against clientExcludedTokens & in-batch tokens
        const verifiedChannels: SimilarChannel[] = [];
        const seenBatchTokens = new Set<string>();

        for (const ch of data.channels) {
          if (!ch || !ch.channelName) continue;

          const candidateTokens = getChannelTokens({
            channelName: ch.channelName,
            channelUrl: ch.channelUrl,
            contactEmail: ch.contactEmail,
          });

          // Check against excluded tokens
          let isDuplicate = false;
          for (const token of candidateTokens) {
            if (clientExcludedTokens.has(token) || seenBatchTokens.has(token)) {
              isDuplicate = true;
              break;
            }
          }

          if (isDuplicate) continue;

          // Accept channel
          verifiedChannels.push({
            id: `sim_${Date.now()}_${startIdx + verifiedChannels.length}`,
            channelName: ch.channelName || 'YouTube Creator',
            channelUrl: ch.channelUrl || `https://www.youtube.com/results?search_query=${encodeURIComponent(ch.channelName)}`,
            niche: ch.niche || targetNiche,
            subscriberTier: ch.subscriberTier || '250K - 1M',
            description: ch.description || 'Active YouTube creator producing similar high-performing video content.',
            contactEmail: ch.contactEmail || 'Contact via YouTube About Page',
            sampleVideoTitle: ch.sampleVideoTitle || `${ch.channelName} Featured Video`,
            sampleVideoUrl: ch.sampleVideoUrl || `https://www.youtube.com/watch?v=dQw4w9WgXcQ`,
            similarityReason: ch.similarityReason || `High audience overlap with seed channels in ${ch.niche || targetNiche}.`,
            isDuplicate: false,
          });

          for (const token of candidateTokens) {
            seenBatchTokens.add(token);
          }
        }

        if (isAppend) {
          setSimilarChannels((prev) => [...prev, ...verifiedChannels]);
          setCurrentPage(nextPage);
          setExportNotice(`Appended ${verifiedChannels.length} new unique leads! Total: ${similarChannels.length + verifiedChannels.length} leads.`);
        } else {
          setSimilarChannels(verifiedChannels);
          setCurrentPage(1);
          setExportNotice(`Discovered ${verifiedChannels.length} unique creator leads for batch 1.`);
        }
      }
    } catch (err: any) {
      console.error('Error finding similar channels:', err);
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
      setTimeout(() => setExportNotice(null), 4000);
    }
  };

  // Add discovered sample videos to main scraper list
  const handleAddDiscoveredToScraper = () => {
    if (similarChannels.length === 0) return;

    // Automatically register discovered similar channels into remembered history
    addChannelsToMemory(similarChannels);

    const newVideos: YouTubeVideo[] = similarChannels.map((ch, idx) => ({
      id: `SIM_VID_${idx}_${Date.now().toString(36)}`,
      url: ch.sampleVideoUrl || `https://www.youtube.com/watch?v=dQw4w9WgXcQ`,
      title: ch.sampleVideoTitle || `${ch.channelName} Trending Video`,
      channelName: ch.channelName,
      channelUrl: ch.channelUrl,
      contactEmail: ch.contactEmail || '',
      subscribers: ch.subscriberTier || '',
      niche: ch.niche || targetNiche || 'General',
      publishedDate: '2026-07-25',
      relativeDate: '2 weeks ago',
      viewCount: 350000 + idx * 45000,
      formattedViews: '350K views',
      isLiveStream: false,
      isShort: false,
      duration: '14:20',
      thumbnailUrl: `https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=600&auto=format&fit=crop&q=80`,
      categoryTier: 'high',
      selected: true,
    }));

    onAddSampleVideos(newVideos);
    setExportNotice(`Added ${newVideos.length} similar channel videos to main scraper table!`);
    setTimeout(() => setExportNotice(null), 3500);
  };

  // Direct export similar channels to Google Sheets
  const handleExportSimilarToSheets = async () => {
    if (similarChannels.length === 0) return;
    setIsExportingSheet(true);
    setExportNotice(null);

    try {
      let token = await getAccessToken();
      if (!token) {
        const res = await googleSignIn();
        if (res) token = res.accessToken;
      }

      if (!token) {
        throw new Error('Please sign in with Google to export to Google Drive.');
      }

      // Convert SimilarChannel to YouTubeVideo format for Google Sheets service (Col A = Channel Link)
      const mockVideos: YouTubeVideo[] = similarChannels.map((ch, i) => ({
        id: `ch_${i}`,
        url: ch.sampleVideoUrl || ch.channelUrl,
        title: ch.sampleVideoTitle || `${ch.channelName} Channel`,
        channelName: ch.channelName,
        channelUrl: ch.channelUrl,
        contactEmail: ch.contactEmail || '',
        subscribers: ch.subscriberTier || '',
        niche: ch.niche || targetNiche || 'General',
        publishedDate: '2026-08-01',
        relativeDate: '1 week ago',
        viewCount: 500000,
        formattedViews: '500K views',
        isLiveStream: false,
        isShort: false,
        duration: '10:00',
        thumbnailUrl: '',
        categoryTier: 'high',
        selected: true,
      }));

      const result = await createGoogleSheetWithVideos(
        token,
        mockVideos,
        `Similar Channels Export - ${targetNiche || 'Niche'} - ${new Date().toISOString().split('T')[0]}`
      );

      setExportedSheetUrl(result.spreadsheetUrl);
      setExportNotice(`Exported ${result.rowsExported} similar channels to Google Sheets!`);
    } catch (err: any) {
      console.error('Export error:', err);
      setExportNotice(`Export Notice: ${err.message || 'Error exporting to Google Sheets'}`);
    } finally {
      setIsExportingSheet(false);
    }
  };

  const handleCopyTsv = () => {
    if (similarChannels.length === 0) return;

    const headers = ['Channel Link (Col A)', 'Channel Name', 'Niche', 'Subscribers', 'Contact Email', 'Description'];
    const rows = similarChannels.map((ch) => [
      ch.channelUrl,
      ch.channelName,
      ch.niche,
      ch.subscriberTier,
      ch.contactEmail || '',
      ch.description,
    ]);

    const tsv = [headers.join('\t'), ...rows.map((r) => r.join('\t'))].join('\n');
    navigator.clipboard.writeText(tsv);
    setCopiedTsv(true);
    setTimeout(() => setCopiedTsv(false), 2000);
  };

  return (
    <div className="bg-[#0A0A0A] border border-white/10 rounded-sm mb-6 text-white font-mono shadow-xl overflow-hidden">
      
      {/* Header Toggle */}
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full p-4 bg-[#111] hover:bg-white/5 transition-colors flex items-center justify-between text-left focus:outline-none border-b border-white/10"
      >
        <div className="flex items-center space-x-3">
          <div className="p-2 bg-[#D1FF00]/10 border border-[#D1FF00]/30 rounded-sm">
            <Users className="w-5 h-5 text-[#D1FF00]" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h3 className="text-sm font-bold uppercase tracking-wider text-white">
                Similar Channel Finder & Sheets Import
              </h3>
              <span className="px-1.5 py-0.5 text-[9px] bg-[#D1FF00] text-black font-extrabold uppercase rounded-xs">
                AI Powered + De-Duplicated
              </span>
            </div>
            <p className="text-[11px] text-white/50 mt-0.5">
              Import Google Sheets / CSV of YouTube emails & channel links to discover similar non-duplicate creator channels in the same niche.
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2">
          {importedChannels.length > 0 && (
            <span className="px-2 py-0.5 bg-white/10 text-white text-[10px] font-bold rounded-xs">
              {importedChannels.length} Seeds Loaded
            </span>
          )}
          <span className="text-xs text-[#D1FF00] font-bold uppercase tracking-widest">
            {isOpen ? 'Collapse [-]' : 'Expand Finder [+]'}
          </span>
        </div>
      </button>

      {/* Expanded Finder View */}
      {isOpen && (
        <div className="p-5 space-y-6 animate-fade-in">
          
          {/* Section 1: Niche Category & Infinite Lead Batch Controls */}
          <div className="bg-[#111] border border-white/10 p-4 rounded-sm space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-white/10">
              <label className="text-xs font-bold uppercase tracking-wider text-white/80 flex items-center space-x-2">
                <Tag className="w-4 h-4 text-[#D1FF00]" />
                <span>Select Target Content Niche / Category:</span>
              </label>

              {/* Batch Size Selector */}
              <div className="flex items-center space-x-2">
                <span className="text-[10px] text-white/50 uppercase font-bold">Batch Size:</span>
                {[25, 50, 100, 200].map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setBatchSize(size)}
                    className={`px-2 py-1 text-[10px] font-bold uppercase border rounded-xs transition-colors ${
                      batchSize === size
                        ? 'bg-[#D1FF00] text-black border-[#D1FF00] font-extrabold'
                        : 'bg-black text-white/60 border-white/10 hover:border-white/30 hover:text-white'
                    }`}
                  >
                    {size} Leads
                  </button>
                ))}
              </div>
            </div>

            {/* Category Pills */}
            <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto pr-1 custom-scrollbar">
              {NICHES_LIST.map((niche) => (
                <button
                  key={niche}
                  onClick={() => {
                    setTargetNiche(niche);
                    onSelectNiche(niche);
                  }}
                  className={`px-3 py-1.5 text-xs font-bold uppercase tracking-wider rounded-xs border transition-all ${
                    targetNiche === niche
                      ? 'bg-[#D1FF00] text-black border-[#D1FF00] font-extrabold'
                      : 'bg-black text-white/70 border-white/10 hover:border-white/40 hover:text-white'
                  }`}
                >
                  {niche}
                </button>
              ))}
            </div>

            {/* Micro Topic / Sub-niche Input & Quick Preset Pills */}
            <div className="pt-2 border-t border-white/10 space-y-2">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-white/40 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={subNicheInput}
                    onChange={(e) => setSubNicheInput(e.target.value)}
                    placeholder="Enter micro-topic focus (e.g. Budget Travel, Yoga & Pilates, Side-Hustles, Faceless Ambient)..."
                    className="w-full pl-9 pr-3 py-2 bg-black border border-white/10 rounded-sm text-xs text-white placeholder-white/30 font-mono focus:outline-none focus:border-[#D1FF00]"
                  />
                </div>
                {subNicheInput && (
                  <button
                    onClick={() => setSubNicheInput('')}
                    className="px-2.5 py-2 text-xs text-white/40 hover:text-white uppercase font-bold border border-white/10 bg-black"
                  >
                    Clear Topic
                  </button>
                )}
              </div>

              {/* Sub-niche Preset Pills */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[10px] text-white/40 uppercase tracking-wider mr-1">
                  Quick Topics ({targetNiche}):
                </span>
                {subNichePresets.map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    onClick={() => setSubNicheInput(sub)}
                    className={`px-2 py-0.5 text-[10px] font-mono rounded-xs border transition-colors ${
                      subNicheInput === sub
                        ? 'bg-white text-black border-white font-bold'
                        : 'bg-black text-white/60 border-white/10 hover:border-white/30 hover:text-white'
                    }`}
                  >
                    + {sub}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Section 2: Import Google Sheets / CSV Seeds */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            
            {/* Input Box / File Upload */}
            <div className="bg-[#111] border border-white/10 p-4 rounded-sm space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold uppercase text-white/80 flex items-center space-x-2">
                  <Upload className="w-4 h-4 text-[#D1FF00]" />
                  <span>Import Sheets / CSV Channel Data</span>
                </label>

                <button
                  onClick={handleImportFromCurrentScraped}
                  disabled={scrapedVideos.length === 0}
                  className="text-[10px] text-[#D1FF00] hover:underline uppercase font-bold disabled:opacity-40"
                  title="Import channels from the current scraped video table"
                >
                  + Import {scrapedVideos.length} Scraped Channels
                </button>
              </div>

              <textarea
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={`Paste rows copied from Google Sheets / CSV here:\nhttps://youtube.com/@mkbhd\tmarques@mkbhd.com\tTech\nhttps://youtube.com/@fireship\thello@fireship.io\tCoding`}
                rows={4}
                className="w-full bg-[#050505] border border-white/10 rounded-sm p-3 text-xs text-white placeholder-white/30 font-mono focus:outline-none focus:border-[#D1FF00] transition-colors"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="px-3 py-1.5 bg-black border border-white/20 text-white text-xs font-bold uppercase rounded-sm cursor-pointer hover:border-white transition-colors flex items-center space-x-1.5">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#D1FF00]" />
                  <span>Upload .CSV/.TSV File</span>
                  <input type="file" accept=".csv,.tsv,.txt" onChange={handleFileUpload} className="hidden" />
                </label>

                <button
                  onClick={handleParseImportText}
                  disabled={!importText.trim()}
                  className="px-4 py-1.5 bg-[#D1FF00] hover:bg-white disabled:opacity-40 text-black font-extrabold uppercase text-xs rounded-sm transition-all flex items-center space-x-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Parse Seed Channels</span>
                </button>
              </div>
            </div>

            {/* Seed Channels List & De-duplication Status */}
            <div className="bg-[#111] border border-white/10 p-4 rounded-sm space-y-3 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between pb-2 border-b border-white/10">
                  <div className="flex items-center space-x-2">
                    <ShieldCheck className="w-4 h-4 text-[#D1FF00]" />
                    <span className="text-xs font-bold uppercase text-white/80">
                      Loaded Seed Channels ({importedChannels.length})
                    </span>
                  </div>

                  {importedChannels.length > 0 && (
                    <button
                      onClick={handleClearAllSeeds}
                      className="text-[10px] text-red-400 hover:text-red-300 uppercase font-bold flex items-center space-x-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Clear All</span>
                    </button>
                  )}
                </div>

                {importedChannels.length === 0 ? (
                  <div className="p-6 text-center text-white/40 text-xs space-y-1">
                    <p>No seed channels imported yet.</p>
                    <p className="text-[10px] text-white/30">
                      Paste Google Sheets channel links or click "+ Import Scraped Channels" above.
                    </p>
                  </div>
                ) : (
                  <div className="max-h-36 overflow-y-auto space-y-1 mt-2 pr-1 custom-scrollbar">
                    {importedChannels.map((ch) => (
                      <div
                        key={ch.id}
                        className="flex items-center justify-between p-2 bg-[#050505] border border-white/5 rounded-xs text-xs"
                      >
                        <div className="flex items-center space-x-2 truncate">
                          <span className="font-bold text-white truncate">{ch.channelName}</span>
                          {ch.email && (
                            <span className="text-[10px] text-white/50 flex items-center space-x-1 truncate">
                              <Mail className="w-3 h-3 text-[#D1FF00]" />
                              <span>{ch.email}</span>
                            </span>
                          )}
                        </div>

                        <button
                          onClick={() => handleRemoveImported(ch.id)}
                          className="text-white/30 hover:text-red-400 p-1 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Action Button: Find Similar Channels */}
              <div className="pt-2 border-t border-white/10">
                <button
                  onClick={() => handleFindSimilar()}
                  disabled={isLoading}
                  className="w-full py-3 bg-[#D1FF00] hover:bg-white disabled:opacity-50 text-black font-extrabold uppercase tracking-wider text-xs rounded-sm shadow-md transition-all flex items-center justify-center space-x-2"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-black" />
                      <span>Searching AI Engine for Similar Creators...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 text-black" />
                      <span>Discover Similar Non-Duplicate Channels ({targetNiche})</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Section 3: Discovered Similar Channels Results */}
          {similarChannels.length > 0 && (
            <div className="bg-[#111] border border-white/10 p-5 rounded-sm space-y-4">
              
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-[#D1FF00] flex items-center space-x-2">
                    <Check className="w-4 h-4 text-[#D1FF00]" />
                    <span>Discovered {similarChannels.length} Unique Similar Channels ({targetNiche})</span>
                  </h4>
                  <p className="text-[11px] text-white/50 mt-0.5">
                    De-duplication active: All channels are guaranteed distinct from seed inputs and existing scraped list.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    onClick={handleExportSimilarToSheets}
                    disabled={isExportingSheet}
                    className="px-3.5 py-1.5 bg-[#D1FF00] hover:bg-white text-black font-extrabold uppercase text-xs rounded-sm transition-colors flex items-center space-x-1.5"
                  >
                    {isExportingSheet ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                    )}
                    <span>Export to Google Sheets</span>
                  </button>

                  <button
                    onClick={handleCopyTsv}
                    className="px-3 py-1.5 bg-black border border-white/20 text-white hover:border-white font-bold uppercase text-xs rounded-sm transition-colors flex items-center space-x-1"
                  >
                    {copiedTsv ? <Check className="w-3.5 h-3.5 text-[#D1FF00]" /> : <Table className="w-3.5 h-3.5" />}
                    <span>{copiedTsv ? 'TSV Copied!' : 'Copy TSV'}</span>
                  </button>

                  <button
                    onClick={handleAddDiscoveredToScraper}
                    className="px-3.5 py-1.5 bg-white text-black hover:bg-[#D1FF00] font-extrabold uppercase text-xs rounded-sm transition-colors flex items-center space-x-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Videos to Scraper</span>
                  </button>
                </div>
              </div>

              {exportNotice && (
                <div className="p-3 bg-[#D1FF00]/10 border border-[#D1FF00]/30 rounded-xs text-xs text-white flex items-center justify-between">
                  <span>{exportNotice}</span>
                  {exportedSheetUrl && (
                    <a
                      href={exportedSheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#D1FF00] font-bold underline flex items-center space-x-1"
                    >
                      <span>Open Sheet</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}

              {/* Similar Channels Data Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-white/10 text-white/40 uppercase tracking-wider text-[10px] bg-black">
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3">Col A: Channel Link</th>
                      <th className="py-2.5 px-3">Col B: Channel Name</th>
                      <th className="py-2.5 px-3">Niche</th>
                      <th className="py-2.5 px-3">Subscribers</th>
                      <th className="py-2.5 px-3">Contact Email</th>
                      <th className="py-2.5 px-3">Similarity Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {similarChannels.map((ch, idx) => (
                      <tr key={ch.id} className="hover:bg-white/5 transition-colors">
                        <td className="py-2.5 px-3 font-mono text-[10px] text-white/40">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#D1FF00] truncate max-w-[200px]">
                          <a
                            href={ch.channelUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:underline flex items-center space-x-1 truncate"
                          >
                            <span className="truncate">{ch.channelUrl}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        </td>
                        <td className="py-2.5 px-3 font-bold text-white whitespace-nowrap">
                          {ch.channelName}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="px-2 py-0.5 bg-[#D1FF00]/10 border border-[#D1FF00]/30 text-[#D1FF00] text-[10px] uppercase font-bold rounded-xs">
                            {ch.niche}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-white/70 whitespace-nowrap">
                          {ch.subscriberTier}
                        </td>
                        <td className="py-2.5 px-3 text-white/60 text-[11px] whitespace-nowrap">
                          {ch.contactEmail || 'N/A'}
                        </td>
                        <td className="py-2.5 px-3 text-white/50 text-[11px] max-w-[280px]">
                          {ch.similarityReason}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Infinite Lead Discovery Action Bar */}
              <div className="pt-3 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="text-xs text-white/60 font-mono">
                  Total Leads Discovered: <strong className="text-[#D1FF00]">{similarChannels.length} Channels</strong> across <strong className="text-white">{currentPage} Batch{currentPage > 1 ? 'es' : ''}</strong>
                </div>

                <div className="flex items-center space-x-2 w-full sm:w-auto">
                  <button
                    onClick={() => handleFindSimilar(true)}
                    disabled={isLoadingMore || isLoading}
                    className="flex-1 sm:flex-initial px-5 py-2.5 bg-[#D1FF00] hover:bg-white text-black font-extrabold uppercase text-xs rounded-sm shadow-lg transition-all flex items-center justify-center space-x-2"
                  >
                    {isLoadingMore ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Fetching Page {currentPage + 1}...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4 text-black" />
                        <span>+ Discover {batchSize} More Infinite Leads (Batch {currentPage + 1})</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

            </div>
          )}

        </div>
      )}

    </div>
  );
};
