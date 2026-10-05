import React, { useState, useMemo } from 'react';
import {
  AlertTriangle,
  X,
  Download,
  Copy,
  Check,
  Search,
  ExternalLink,
  Info,
  Filter,
  FileSpreadsheet,
} from 'lucide-react';
import { CsvDatasetUrlRecord } from '../types';

export interface CsvDiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
  datasetName: string;
  totalSourceRows: number;
  validUrlsCount: number;
  invalidUrlsCount: number;
  duplicateUrlsCount: number;
  uniqueUrlsCount: number;
  records: CsvDatasetUrlRecord[]; // Non-openable or audit records
}

export const CsvDiagnosticsModal: React.FC<CsvDiagnosticsModalProps> = ({
  isOpen,
  onClose,
  datasetName,
  totalSourceRows,
  validUrlsCount,
  invalidUrlsCount,
  duplicateUrlsCount,
  uniqueUrlsCount,
  records,
}) => {
  const [filterType, setFilterType] = useState<'ALL' | 'MISSING' | 'MALFORMED' | 'DUPLICATE'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedReport, setCopiedReport] = useState(false);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  // Filter non-openable records
  const nonOpenableRecords = useMemo(() => {
    return records.filter(
      (r) => r.isValidUrl === false || r.status === 'INVALID' || r.isDuplicate === true
    );
  }, [records]);

  // Specific categorized breakdowns
  const missingRecords = useMemo(() => {
    return nonOpenableRecords.filter(
      (r) =>
        (!r.rawUrl || !r.rawUrl.trim() || r.invalidReason?.toLowerCase().includes('missing url')) &&
        !r.isDuplicate
    );
  }, [nonOpenableRecords]);

  const malformedRecords = useMemo(() => {
    return nonOpenableRecords.filter(
      (r) =>
        r.rawUrl &&
        r.rawUrl.trim() &&
        r.isValidUrl === false &&
        !r.invalidReason?.toLowerCase().includes('missing url') &&
        !r.isDuplicate
    );
  }, [nonOpenableRecords]);

  const duplicateRecordsList = useMemo(() => {
    return nonOpenableRecords.filter((r) => r.isDuplicate === true);
  }, [nonOpenableRecords]);

  // Applied filtered list
  const displayRecords = useMemo(() => {
    let list = nonOpenableRecords;
    if (filterType === 'MISSING') list = missingRecords;
    else if (filterType === 'MALFORMED') list = malformedRecords;
    else if (filterType === 'DUPLICATE') list = duplicateRecordsList;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(
        (r) =>
          r.channelName?.toLowerCase().includes(q) ||
          r.rawUrl?.toLowerCase().includes(q) ||
          r.invalidReason?.toLowerCase().includes(q) ||
          String(r.sourceRowIndex || r.rowNumber).includes(q)
      );
    }

    return list;
  }, [nonOpenableRecords, missingRecords, malformedRecords, duplicateRecordsList, filterType, searchQuery]);

  if (!isOpen) return null;

  // Export diagnostic report as CSV
  const handleExportCsv = () => {
    const headers = ['SOURCE ROW', 'CHANNEL / CREATOR', 'URL', 'IMPORT STATUS', 'REASON', 'RAW ROW DATA'];
    const rows = nonOpenableRecords.map((r) => {
      const srcRow = r.sourceRowIndex || r.rowNumber + 1;
      const status = r.isDuplicate
        ? 'DUPLICATE URL'
        : !r.rawUrl || !r.rawUrl.trim()
        ? 'MISSING URL'
        : 'INVALID URL';
      const cleanReason = (r.invalidReason || 'Non-openable lead record').replace(/"/g, '""');
      const cleanChannel = (r.channelName || r.title || 'N/A').replace(/"/g, '""');
      const cleanUrl = (r.rawUrl || '').replace(/"/g, '""');
      const cleanRaw = (r.rawFields ? r.rawFields.join(' | ') : '').replace(/"/g, '""');

      return `"${srcRow}","${cleanChannel}","${cleanUrl}","${status}","${cleanReason}","${cleanRaw}"`;
    });

    const csvContent = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit_non_openable_rows_${datasetName.replace(/\.[^/.]+$/, '')}_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // Copy summary to clipboard
  const handleCopySummary = () => {
    const lines = [
      `DATASET AUDIT & ROW INTEGRITY REPORT`,
      `Dataset: ${datasetName}`,
      `Total Source Rows: ${totalSourceRows}`,
      `Valid Openable URLs: ${validUrlsCount}`,
      `Non-Openable / Invalid: ${invalidUrlsCount}`,
      `Unique URLs: ${uniqueUrlsCount}`,
      `Duplicate Rows: ${duplicateUrlsCount}`,
      ``,
      `--- AFFECTED ROWS BREAKDOWN ---`,
      ...nonOpenableRecords.map((r) => {
        const srcRow = r.sourceRowIndex || r.rowNumber + 1;
        const status = r.isDuplicate
          ? 'DUPLICATE URL'
          : !r.rawUrl || !r.rawUrl.trim()
          ? 'MISSING URL'
          : 'INVALID URL';
        return `Row #${srcRow} | Channel: ${r.channelName || 'N/A'} | URL: "${r.rawUrl || ''}" | Status: ${status} | Reason: ${r.invalidReason || 'Non-openable'}`;
      }),
    ];

    navigator.clipboard.writeText(lines.join('\n'));
    setCopiedReport(true);
    setTimeout(() => setCopiedReport(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-xs p-4 font-mono animate-in fade-in duration-150">
      <div className="bg-[#111] border border-amber-500/50 rounded-xs max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl text-white">
        
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-white/10 p-4 shrink-0 bg-[#161616]">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-amber-500/10 border border-amber-500/40 rounded-xs text-amber-400">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h3 className="text-sm font-black uppercase tracking-wider text-white">
                  Source Dataset Integrity & Non-Openable Rows Audit
                </h3>
                <span className="text-[10px] px-2 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded-2xs font-bold uppercase">
                  {nonOpenableRecords.length} Non-Openable
                </span>
              </div>
              <p className="text-xs text-white/50 truncate max-w-xl">
                Dataset: <span className="text-white font-bold">{datasetName}</span> • All source rows are retained and never discarded.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-white/40 hover:text-white transition-colors p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mathematical Accounting Summary Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 p-3 bg-black border-b border-white/10 text-xs shrink-0">
          <div className="bg-[#181818] p-2.5 rounded-xs border border-white/10">
            <div className="text-[10px] text-white/50 uppercase font-bold">Source Rows</div>
            <div className="text-lg font-black text-white">{totalSourceRows.toLocaleString()}</div>
          </div>
          <div className="bg-[#181818] p-2.5 rounded-xs border border-[#D1FF00]/30">
            <div className="text-[10px] text-[#D1FF00]/70 uppercase font-bold">Valid URLs</div>
            <div className="text-lg font-black text-[#D1FF00]">{validUrlsCount.toLocaleString()}</div>
          </div>
          <div className="bg-[#181818] p-2.5 rounded-xs border border-amber-500/40">
            <div className="text-[10px] text-amber-400/80 uppercase font-bold">Invalid / Missing</div>
            <div className="text-lg font-black text-amber-400">{invalidUrlsCount.toLocaleString()}</div>
          </div>
          <div className="bg-[#181818] p-2.5 rounded-xs border border-white/10">
            <div className="text-[10px] text-white/50 uppercase font-bold">Unique URLs</div>
            <div className="text-lg font-black text-white">{uniqueUrlsCount.toLocaleString()}</div>
          </div>
          <div className="bg-[#181818] p-2.5 rounded-xs border border-white/10">
            <div className="text-[10px] text-white/50 uppercase font-bold">Duplicates</div>
            <div className="text-lg font-black text-white/70">{duplicateUrlsCount.toLocaleString()}</div>
          </div>
        </div>

        {/* Explanation Note */}
        <div className="px-4 py-2 bg-amber-500/5 border-b border-amber-500/20 text-[11px] text-amber-300/90 flex items-start space-x-2 shrink-0">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
          <div>
            <strong>Reconciliation Status:</strong> {totalSourceRows} Source Rows = {validUrlsCount} Valid URLs + {invalidUrlsCount} Invalid/Missing.
            These {invalidUrlsCount} rows were retained in the dataset so no lead data is lost, but are excluded from browser tab launching.
          </div>
        </div>

        {/* Filter Controls & Search */}
        <div className="p-3 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-[#141414] shrink-0 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => setFilterType('ALL')}
              className={`px-2.5 py-1 rounded-2xs font-bold uppercase transition-colors ${
                filterType === 'ALL'
                  ? 'bg-amber-400 text-black'
                  : 'bg-black text-white/60 hover:text-white border border-white/15'
              }`}
            >
              All Non-Openable ({nonOpenableRecords.length})
            </button>
            <button
              onClick={() => setFilterType('MISSING')}
              className={`px-2.5 py-1 rounded-2xs font-bold uppercase transition-colors ${
                filterType === 'MISSING'
                  ? 'bg-amber-400 text-black'
                  : 'bg-black text-white/60 hover:text-white border border-white/15'
              }`}
            >
              Blank / Missing URL ({missingRecords.length})
            </button>
            <button
              onClick={() => setFilterType('MALFORMED')}
              className={`px-2.5 py-1 rounded-2xs font-bold uppercase transition-colors ${
                filterType === 'MALFORMED'
                  ? 'bg-amber-400 text-black'
                  : 'bg-black text-white/60 hover:text-white border border-white/15'
              }`}
            >
              Malformed / Invalid ({malformedRecords.length})
            </button>
            {duplicateRecordsList.length > 0 && (
              <button
                onClick={() => setFilterType('DUPLICATE')}
                className={`px-2.5 py-1 rounded-2xs font-bold uppercase transition-colors ${
                  filterType === 'DUPLICATE'
                    ? 'bg-amber-400 text-black'
                    : 'bg-black text-white/60 hover:text-white border border-white/15'
                }`}
              >
                Duplicate URLs ({duplicateRecordsList.length})
              </button>
            )}
          </div>

          <div className="relative min-w-[200px]">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-white/40" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by row, channel, reason..."
              className="w-full bg-black border border-white/20 rounded-2xs pl-8 pr-2.5 py-1 text-xs text-white placeholder:text-white/30 focus:border-amber-400 focus:outline-none"
            />
          </div>
        </div>

        {/* Diagnostic Records Table */}
        <div className="overflow-y-auto flex-1 p-3">
          {displayRecords.length === 0 ? (
            <div className="py-12 text-center text-white/40 space-y-2">
              <Check className="w-8 h-8 text-[#D1FF00] mx-auto opacity-70" />
              <p className="text-xs">No records matching the selected diagnostic filter.</p>
            </div>
          ) : (
            <div className="border border-white/10 rounded-xs overflow-hidden bg-black">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#181818] text-white/60 uppercase font-bold tracking-wider border-b border-white/10 text-[10px]">
                    <th className="p-2.5 w-24">Source Row</th>
                    <th className="p-2.5">Channel / Creator</th>
                    <th className="p-2.5">URL Value</th>
                    <th className="p-2.5">Import Status</th>
                    <th className="p-2.5">Diagnostic Reason</th>
                    <th className="p-2.5 text-right w-16">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-mono">
                  {displayRecords.map((r) => {
                    const srcRow = r.sourceRowIndex || r.rowNumber + 1;
                    const isMissing = !r.rawUrl || !r.rawUrl.trim() || r.invalidReason?.toLowerCase().includes('missing url');
                    const isDup = r.isDuplicate === true;
                    const isExpanded = expandedRowId === r.id;

                    return (
                      <React.Fragment key={r.id}>
                        <tr className="hover:bg-white/5 transition-colors">
                          <td className="p-2.5 font-bold text-amber-400">
                            Row #{srcRow}
                          </td>
                          <td className="p-2.5 text-white font-medium max-w-[180px] truncate">
                            {r.channelName || r.title || <span className="text-white/30 italic">[No Channel Name]</span>}
                          </td>
                          <td className="p-2.5 max-w-[200px] truncate text-white/80">
                            {isMissing ? (
                              <span className="text-white/30 italic">[Blank / Empty URL]</span>
                            ) : (
                              <span className="text-amber-200/90 truncate block">{r.rawUrl}</span>
                            )}
                          </td>
                          <td className="p-2.5 whitespace-nowrap">
                            {isDup ? (
                              <span className="px-1.5 py-0.5 bg-blue-500/20 text-blue-300 border border-blue-500/40 rounded-2xs text-[10px] font-bold uppercase">
                                Duplicate URL
                              </span>
                            ) : isMissing ? (
                              <span className="px-1.5 py-0.5 bg-red-500/20 text-red-300 border border-red-500/40 rounded-2xs text-[10px] font-bold uppercase">
                                Missing URL
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded-2xs text-[10px] font-bold uppercase">
                                Invalid URL
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 text-white/70 text-[11px]">
                            {r.invalidReason || (isMissing ? 'Empty URL cell in source row' : 'Malformed link')}
                          </td>
                          <td className="p-2.5 text-right">
                            {r.rawFields && r.rawFields.length > 0 && (
                              <button
                                onClick={() => setExpandedRowId(isExpanded ? null : r.id)}
                                className="text-[10px] text-white/40 hover:text-white underline uppercase"
                              >
                                {isExpanded ? 'Hide' : 'Raw'}
                              </button>
                            )}
                          </td>
                        </tr>

                        {isExpanded && r.rawFields && (
                          <tr className="bg-[#181818]/60 border-t border-white/5">
                            <td colSpan={6} className="p-3 text-[11px] text-white/70 space-y-1">
                              <div className="font-bold text-[#D1FF00] uppercase text-[10px]">
                                Raw Source Spreadsheet Cells:
                              </div>
                              <div className="flex flex-wrap gap-2 text-xs font-mono bg-black p-2 rounded-2xs border border-white/10">
                                {r.rawFields.map((field, fIdx) => (
                                  <span key={fIdx} className="bg-white/5 px-2 py-0.5 rounded-2xs border border-white/10">
                                    <span className="text-white/40 text-[10px]">Col {fIdx + 1}:</span> {field || '<empty>'}
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Modal Footer with Actions */}
        <div className="p-3 border-t border-white/10 bg-[#161616] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0 text-xs">
          <div className="text-white/50 text-[11px]">
            Showing <strong className="text-white">{displayRecords.length}</strong> of{' '}
            <strong className="text-amber-400">{nonOpenableRecords.length}</strong> non-openable records
          </div>

          <div className="flex items-center space-x-2">
            <button
              onClick={handleCopySummary}
              className="px-3 py-1.5 bg-[#222] hover:bg-white/10 border border-white/20 text-white font-bold uppercase rounded-xs transition-colors flex items-center space-x-1.5"
            >
              {copiedReport ? <Check className="w-3.5 h-3.5 text-[#D1FF00]" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedReport ? 'Copied Report' : 'Copy Summary'}</span>
            </button>

            <button
              onClick={handleExportCsv}
              className="px-3 py-1.5 bg-[#D1FF00] hover:bg-white text-black font-extrabold uppercase tracking-wider rounded-xs transition-colors flex items-center space-x-1.5 shadow-sm"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Diagnostic CSV</span>
            </button>

            <button
              onClick={onClose}
              className="px-3 py-1.5 bg-black hover:bg-white/10 border border-white/20 text-white font-bold uppercase rounded-xs transition-colors"
            >
              Close
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
