import React, { useState, useRef } from 'react';
import {
  Upload,
  Table,
  Link,
  Sparkles,
  FileSpreadsheet,
  X,
  Play,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { CsvDataset, CsvDatasetUrlRecord } from '../types';
import {
  parseCsvContent,
  detectUrlColumnIndex,
  extractDatasetUrlRecords,
  parseRawPastedUrls,
  generateContentHash,
  normalizeYouTubeUrl,
} from '../utils/csvImporter';
import { checkDuplicateDataset } from '../utils/csvDatasetStorage';

interface CsvImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDatasetParsed: (
    dataset: CsvDataset,
    existingDuplicate?: CsvDataset | null
  ) => void;
}

export const CsvImportModal: React.FC<CsvImportModalProps> = ({
  isOpen,
  onClose,
  onDatasetParsed,
}) => {
  const [activeTab, setActiveTab] = useState<
    'upload' | 'paste_csv' | 'paste_urls' | 'google_sheets' | 'sample'
  >('upload');

  const [datasetName, setDatasetName] = useState<string>('');
  const [rawText, setRawText] = useState<string>('');
  const [googleSheetsUrl, setGoogleSheetsUrl] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  // Process and build dataset
  const processImport = async (
    text: string,
    sourceName: string,
    importSource: 'file_upload' | 'pasted_csv' | 'pasted_urls' | 'google_sheets'
  ) => {
    setErrorMessage('');
    if (!text.trim()) {
      setErrorMessage('Please provide valid CSV content or URLs.');
      return;
    }

    setIsLoading(true);

    try {
      const contentHash = generateContentHash(text);
      const datasetId = `ds_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const now = new Date().toISOString();

      let headers: string[] = [];
      let rows: string[][] = [];
      let items: CsvDatasetUrlRecord[] = [];
      let urlColIdx = 0;

      if (importSource === 'pasted_urls') {
        const parsed = parseRawPastedUrls(text, datasetId);
        headers = parsed.headers;
        rows = parsed.rows;
        items = parsed.records;
        urlColIdx = 0;
      } else {
        const parsed = parseCsvContent(text);
        if (parsed.rows.length === 0) {
          setErrorMessage('No data rows found in CSV or Sheets file.');
          setIsLoading(false);
          return;
        }

        urlColIdx = detectUrlColumnIndex(parsed.rows);
        headers = parsed.headers;
        rows = parsed.rows;
        items = extractDatasetUrlRecords(headers, rows, urlColIdx, datasetId);
      }

      if (items.length === 0) {
        setErrorMessage('No valid YouTube or web links found in dataset.');
        setIsLoading(false);
        return;
      }

      const validItems = items.filter((it) => it.isValidUrl !== false && it.status !== 'INVALID');
      const invalidItems = items.filter((it) => it.isValidUrl === false || it.status === 'INVALID');
      const duplicateItems = items.filter((it) => it.isDuplicate === true);
      const uniqueValidCount = validItems.length - duplicateItems.length;

      // Filter pipeline: valid -> not duplicate -> check subscribers
      const under1kItems = validItems.filter((it) => !it.isDuplicate && it.subscriberStatus === 'BELOW_THRESHOLD');
      const unknownSubsItems = validItems.filter((it) => !it.isDuplicate && it.subscriberStatus === 'UNKNOWN');
      const qualifiedItems = validItems.filter((it) => !it.isDuplicate && it.subscriberStatus === 'QUALIFIED');
      const openableCount = qualifiedItems.length;

      const finalName = (datasetName.trim() || sourceName).replace(/\.[^/.]+$/, '') + '.csv';

      const dataset: CsvDataset = {
        id: datasetId,
        name: finalName,
        importSource,
        importedAt: now,
        updatedAt: now,
        headers,
        totalRows: items.length, // Complete source rows (e.g. 2949)
        totalUrls: validItems.length, // Valid YouTube URLs (e.g. 2934)
        validUrls: validItems.length,
        uniqueUrls: uniqueValidCount,
        duplicateUrls: duplicateItems.length,
        invalidUrls: invalidItems.length, // Non-openable / missing URLs (e.g. 15)
        under1kSubsCount: under1kItems.length,
        unknownSubsCount: unknownSubsItems.length,
        qualifiedSubsCount: qualifiedItems.length,
        openableCount, // Qualified open queue count
        openedCount: 0,
        remainingCount: openableCount, // Remaining openable channels
        failedCount: 0,
        skippedCount: 0,
        status: 'PENDING',
        currentBatchIndex: 0,
        lastOpenedIndex: 0,
        batchSize: 20,
        delayMs: 600,
        urlColumnIndex: urlColIdx,
        contentHash,
        items, // Retains ALL source rows without deletion
      };

      // Check for duplicate dataset
      const sampleUrls = validItems.slice(0, 5).map((it) => it.normalizedUrl);
      const dupCheck = await checkDuplicateDataset(finalName, contentHash, sampleUrls);

      setIsLoading(false);
      onDatasetParsed(dataset, dupCheck.exists ? dupCheck.existingDataset : null);
      onClose();
    } catch (err: any) {
      setIsLoading(false);
      setErrorMessage(err?.message || 'Failed to process import.');
    }
  };

  // 1. File Upload Handler
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      const content = evt.target?.result as string;
      if (content) {
        processImport(content, file.name, 'file_upload');
      }
    };
    reader.readAsText(file);
  };

  // 2. Google Sheets Import
  const handleFetchGoogleSheets = async () => {
    if (!googleSheetsUrl.trim()) {
      setErrorMessage('Please enter a Google Sheets URL.');
      return;
    }

    setIsLoading(true);
    setErrorMessage('');

    const inputUrl = googleSheetsUrl.trim();

    try {
      // 1. Try server proxy first (avoids CORS restrictions and handles complete file download)
      let csvText = '';
      try {
        const proxyRes = await fetch('/api/fetch-google-sheet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: inputUrl }),
        });
        if (proxyRes.ok) {
          const proxyData = await proxyRes.json();
          if (proxyData.success && proxyData.csvText) {
            csvText = proxyData.csvText;
          }
        }
      } catch (proxyErr) {
        console.warn('Google Sheets proxy request failed, trying direct browser fetch:', proxyErr);
      }

      // 2. Fallback to direct client fetch if server proxy was not available
      if (!csvText) {
        let exportUrl = inputUrl;
        if (exportUrl.includes('docs.google.com/spreadsheets/d/')) {
          const idMatch = exportUrl.match(/\/d\/(?:e\/)?([a-zA-Z0-9-_]+)/);
          const gidMatch = exportUrl.match(/[?#&]gid=([0-9]+)/);
          if (idMatch && idMatch[1]) {
            const sheetId = idMatch[1];
            const gidParam = gidMatch ? `&gid=${gidMatch[1]}` : '';
            if (exportUrl.includes('/pub') || exportUrl.includes('/d/e/')) {
              exportUrl = `https://docs.google.com/spreadsheets/d/e/${sheetId}/pub?output=csv${gidParam}`;
            } else {
              exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv${gidParam}`;
            }
          }
        }

        const res = await fetch(exportUrl);
        if (!res.ok) {
          throw new Error('Could not fetch Google Sheet. Ensure sheet sharing is set to "Anyone with the link can view".');
        }
        csvText = await res.text();
      }

      if (!csvText.trim()) {
        throw new Error('Downloaded Google Sheet is empty.');
      }

      await processImport(csvText, 'Google Sheets Import', 'google_sheets');
    } catch (err: any) {
      setIsLoading(false);
      setErrorMessage(err?.message || 'Failed to load Google Sheet. You can copy/paste the CSV contents directly.');
    }
  };

  // 3. Sample Demo Data
  const handleLoadSample = () => {
    const sampleCsv = `Channel Link,Channel Name,Contact Email,Niche,Subscribers,Sample Video Title
https://www.youtube.com/@mkbhd,Marques Brownlee,marques@mkbhd.com,Tech & Gadgets,18.5M,The AI Smartphone Revolution
https://www.youtube.com/@veritasium,Veritasium,business@veritasium.com,Science & Physics,15.2M,The Bizarre Physics of Quantum Computing
https://www.youtube.com/@fireship,Fireship,hello@fireship.io,Software Engineering,3.2M,TypeScript 5.8 in 100 Seconds
https://www.youtube.com/@CleoAbram,Cleo Abram,cleo@cleoabram.com,Tech & Science,2.8M,Why Autonomous Cars Are Finally Here
https://www.youtube.com/@MrBeast,MrBeast,contact@mrbeast.com,Entertainment,250M,I Built 100 Houses in 100 Days
https://www.youtube.com/@LexFridman,Lex Fridman,lex@lexfridman.com,Podcasts & AI,4.1M,Sam Altman on Future of AI
https://www.youtube.com/@aliabdaal,Ali Abdaal,ali@aliabdaal.com,Productivity,5.3M,How I Manage My Life in Notion
https://www.youtube.com/@ThomasFrank,Thomas Frank,thomas@collegeinfogeek.com,Productivity,2.9M,Ultimate Note Taking System
https://www.youtube.com/@LinusTechTips,Linus Tech Tips,linus@linustechtips.com,Hardware,15.8M,Building the Ultimate $10000 PC
https://www.youtube.com/@NetworkChuck,Network Chuck,chuck@networkchuck.com,Networking & IT,3.5M,You Need to Learn Python RIGHT NOW
https://www.youtube.com/@HusseinNasser,Hussein Nasser,hussein@database.io,Databases & Backend,420K,HTTP/3 Explained Deep Dive
https://www.youtube.com/@TraversyMedia,Traversy Media,brad@traversymedia.com,Web Dev,2.2M,React & Node Full Stack Course
https://www.youtube.com/@ThePrimeagen,ThePrimeagen,prime@primeagen.com,Coding & Tech,650K,Why Rust is Taking Over Web3
https://www.youtube.com/@WebDevSimplified,Web Dev Simplified,kyle@webdevsimplified.com,Frontend,1.6M,React Custom Hooks Masterclass
https://www.youtube.com/@JackForge,Jack Forge,jack@jackforge.dev,SaaS & Solopreneur,180K,How I Built $10k/mo Micro SaaS
https://www.youtube.com/@FreeCodeCamp,freeCodeCamp.org,support@freecodecamp.org,Education,9.8M,Full Stack Development Roadmap 2026
https://www.youtube.com/@TechLead,TechLead,techlead@techlead.com,Career & Finance,1.4M,Ex-Google Engineer Exposes Tech Job Market
https://www.youtube.com/@JomaTech,Joma Tech,joma@jomatech.com,Tech Comedy,2.1M,A Day in the Life of a Silicon Valley Software Engineer
https://www.youtube.com/@Dave2D,Dave2D,dave@dave2d.com,Laptops & Tech,3.8M,The Best MacBook Pro Alternative in 2026
https://www.youtube.com/@UnboxTherapy,Unbox Therapy,lewis@unboxtherapy.com,Gadgets,18.2M,Unboxing the Future of Foldables
https://www.youtube.com/@LKBHD,MKBHD Studio,studio@mkbhd.com,Tech,2.1M,Inside the $1M Youtube Studio Setup
https://www.youtube.com/@TheVerge,The Verge,editor@theverge.com,Tech News,3.4M,Apple Vision Pro 2 Hands-on Review
https://www.youtube.com/@Engadget,Engadget,press@engadget.com,Tech News,1.2M,Tesla Cybercab Deep Dive
https://www.youtube.com/@TechCrunch,TechCrunch,events@techcrunch.com,Startups,850K,Disrupt 2026 Pitch Winner
https://www.youtube.com/@ColdFusion,ColdFusion,dagogo@coldfusion.com,Tech Documentaries,4.8M,How Nvidia Conquered the World`;

    processImport(sampleCsv, 'Sample Tech & Creator Leads.csv', 'pasted_csv');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-xs p-4 font-mono">
      <div className="bg-[#111] border border-[#D1FF00]/40 rounded-xs max-w-2xl w-full p-6 shadow-2xl space-y-5 text-white animate-in fade-in zoom-in-95 duration-150">
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 bg-[#D1FF00]/10 border border-[#D1FF00]/40 rounded-xs text-[#D1FF00]">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-wider text-white">
                Import CSV / URL Dataset
              </h3>
              <p className="text-xs text-white/50">
                All imports are automatically saved to persistent storage.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-white/40 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-white/10 pb-3 text-xs">
          <button
            onClick={() => setActiveTab('upload')}
            className={`px-3 py-1.5 font-bold uppercase rounded-xs transition-colors flex items-center space-x-1.5 ${
              activeTab === 'upload'
                ? 'bg-[#D1FF00] text-black'
                : 'bg-[#1a1a1a] text-white/70 hover:text-white border border-white/10'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload File (.CSV/.TSV)</span>
          </button>

          <button
            onClick={() => setActiveTab('paste_csv')}
            className={`px-3 py-1.5 font-bold uppercase rounded-xs transition-colors flex items-center space-x-1.5 ${
              activeTab === 'paste_csv'
                ? 'bg-[#D1FF00] text-black'
                : 'bg-[#1a1a1a] text-white/70 hover:text-white border border-white/10'
            }`}
          >
            <Table className="w-3.5 h-3.5" />
            <span>Paste CSV Table</span>
          </button>

          <button
            onClick={() => setActiveTab('paste_urls')}
            className={`px-3 py-1.5 font-bold uppercase rounded-xs transition-colors flex items-center space-x-1.5 ${
              activeTab === 'paste_urls'
                ? 'bg-[#D1FF00] text-black'
                : 'bg-[#1a1a1a] text-white/70 hover:text-white border border-white/10'
            }`}
          >
            <Link className="w-3.5 h-3.5" />
            <span>Paste YouTube URLs</span>
          </button>

          <button
            onClick={() => setActiveTab('google_sheets')}
            className={`px-3 py-1.5 font-bold uppercase rounded-xs transition-colors flex items-center space-x-1.5 ${
              activeTab === 'google_sheets'
                ? 'bg-[#D1FF00] text-black'
                : 'bg-[#1a1a1a] text-white/70 hover:text-white border border-white/10'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Google Sheets</span>
          </button>

          <button
            onClick={handleLoadSample}
            className="px-3 py-1.5 bg-[#222] hover:bg-[#D1FF00] hover:text-black border border-[#D1FF00]/40 text-[#D1FF00] font-bold uppercase rounded-xs transition-colors flex items-center space-x-1.5 ml-auto"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Sample Demo</span>
          </button>
        </div>

        {/* Dataset Custom Name Input */}
        <div>
          <label className="text-[10px] uppercase text-white/50 block font-bold mb-1">
            Dataset Name (Optional)
          </label>
          <input
            type="text"
            value={datasetName}
            onChange={(e) => setDatasetName(e.target.value)}
            placeholder="e.g. outreach_august.csv, tech_leads_batch_1.csv"
            className="w-full bg-black border border-white/20 rounded-xs px-3 py-2 text-xs font-mono text-white placeholder:text-white/30 focus:border-[#D1FF00] focus:outline-none"
          />
        </div>

        {/* Error message */}
        {errorMessage && (
          <div className="p-3 bg-red-950/80 border border-red-700 text-red-300 text-xs rounded-xs flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Tab 1: Upload File */}
        {activeTab === 'upload' && (
          <div
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-white/20 hover:border-[#D1FF00] bg-black/60 hover:bg-black rounded-xs p-8 text-center cursor-pointer transition-all space-y-3 group"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,.txt"
              onChange={handleFileUpload}
              className="hidden"
            />
            <div className="w-12 h-12 mx-auto rounded-full bg-[#181818] group-hover:bg-[#D1FF00]/20 flex items-center justify-center text-white/60 group-hover:text-[#D1FF00] transition-colors">
              <Upload className="w-6 h-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-white uppercase tracking-wider">
                Click to browse or drop CSV / TSV file
              </p>
              <p className="text-xs text-white/50 mt-1">
                Supports standard comma/tab delimited files with YouTube links.
              </p>
            </div>
          </div>
        )}

        {/* Tab 2: Paste CSV */}
        {activeTab === 'paste_csv' && (
          <div className="space-y-3">
            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`URL,Channel Name,Contact Email,Niche\nhttps://www.youtube.com/@mkbhd,Marques Brownlee,marques@mkbhd.com,Tech\nhttps://www.youtube.com/@veritasium,Veritasium,business@veritasium.com,Science`}
              rows={7}
              className="w-full bg-black border border-white/20 rounded-xs p-3 text-xs font-mono text-white placeholder:text-white/30 focus:border-[#D1FF00] focus:outline-none"
            />
            <button
              onClick={() => processImport(rawText, 'Pasted CSV', 'pasted_csv')}
              disabled={isLoading || !rawText.trim()}
              className="w-full py-2.5 bg-[#D1FF00] hover:bg-white disabled:opacity-40 text-black font-extrabold uppercase tracking-wider text-xs rounded-xs transition-colors flex items-center justify-center space-x-2"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>{isLoading ? 'Processing...' : 'Parse & Save Dataset'}</span>
            </button>
          </div>
        )}

        {/* Tab 3: Paste Raw URLs */}
        {activeTab === 'paste_urls' && (
          <div className="space-y-3">
            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder={`https://www.youtube.com/@mkbhd\nhttps://www.youtube.com/@veritasium\nhttps://www.youtube.com/@fireship\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://youtu.be/k38B83296`}
              rows={7}
              className="w-full bg-black border border-white/20 rounded-xs p-3 text-xs font-mono text-white placeholder:text-white/30 focus:border-[#D1FF00] focus:outline-none"
            />
            <button
              onClick={() => processImport(rawText, 'Pasted URLs', 'pasted_urls')}
              disabled={isLoading || !rawText.trim()}
              className="w-full py-2.5 bg-[#D1FF00] hover:bg-white disabled:opacity-40 text-black font-extrabold uppercase tracking-wider text-xs rounded-xs transition-colors flex items-center justify-center space-x-2"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>{isLoading ? 'Processing...' : 'Parse & Save URL Dataset'}</span>
            </button>
          </div>
        )}

        {/* Tab 4: Google Sheets */}
        {activeTab === 'google_sheets' && (
          <div className="space-y-4 bg-black/50 p-4 border border-white/10 rounded-xs">
            <div>
              <label className="text-[10px] uppercase text-white/50 block font-bold mb-1">
                Google Sheets Shareable URL
              </label>
              <input
                type="text"
                value={googleSheetsUrl}
                onChange={(e) => setGoogleSheetsUrl(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit"
                className="w-full bg-black border border-white/20 rounded-xs px-3 py-2 text-xs font-mono text-white placeholder:text-white/30 focus:border-[#D1FF00] focus:outline-none"
              />
              <p className="text-[11px] text-white/40 mt-1">
                Make sure the Google Sheet sharing setting is set to <strong>"Anyone with the link can view"</strong>.
              </p>
            </div>

            <button
              onClick={handleFetchGoogleSheets}
              disabled={isLoading || !googleSheetsUrl.trim()}
              className="w-full py-2.5 bg-[#D1FF00] hover:bg-white disabled:opacity-40 text-black font-extrabold uppercase tracking-wider text-xs rounded-xs transition-colors flex items-center justify-center space-x-2"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{isLoading ? 'Fetching Sheet...' : 'Import from Google Sheets'}</span>
            </button>
          </div>
        )}

      </div>
    </div>
  );
};
