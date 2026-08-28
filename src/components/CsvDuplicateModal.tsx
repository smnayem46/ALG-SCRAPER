import React from 'react';
import { AlertCircle, FileText, ArrowRight, RefreshCw, X } from 'lucide-react';
import { CsvDataset } from '../types';

interface CsvDuplicateModalProps {
  isOpen: boolean;
  existingDataset: CsvDataset | null;
  newDatasetName: string;
  newRowCount: number;
  onOpenExisting: (dataset: CsvDataset) => void;
  onMerge: () => void;
  onReplace: () => void;
  onCancel: () => void;
}

export const CsvDuplicateModal: React.FC<CsvDuplicateModalProps> = ({
  isOpen,
  existingDataset,
  newDatasetName,
  newRowCount,
  onOpenExisting,
  onMerge,
  onReplace,
  onCancel,
}) => {
  if (!isOpen || !existingDataset) return null;

  const openedCount = existingDataset.openedCount || 0;
  const remainingCount = existingDataset.remainingCount || (existingDataset.totalUrls - openedCount);
  const percentOpened = existingDataset.totalUrls > 0 ? Math.round((openedCount / existingDataset.totalUrls) * 100) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4 font-mono">
      <div className="bg-[#111] border border-amber-500/40 rounded-xs max-w-lg w-full p-6 shadow-2xl space-y-5 text-white animate-in fade-in zoom-in-95 duration-150">
        
        {/* Modal Header */}
        <div className="flex items-start justify-between border-b border-white/10 pb-3">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 bg-amber-500/20 text-amber-400 rounded-xs">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-wider text-amber-400">
                Dataset Already Exists
              </h3>
              <p className="text-xs text-white/50">
                Identical file or URL collection detected in storage.
              </p>
            </div>
          </div>
          <button
            onClick={onCancel}
            className="text-white/40 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Existing Dataset Summary Box */}
        <div className="bg-black/60 border border-white/10 p-3.5 rounded-xs space-y-2 text-xs">
          <div className="flex items-center justify-between font-bold">
            <span className="text-[#D1FF00] flex items-center space-x-1.5 truncate">
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{existingDataset.name}</span>
            </span>
            <span className="text-white/50 text-[10px]">
              Imported {new Date(existingDataset.importedAt).toLocaleDateString()}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1 text-center font-mono">
            <div className="bg-[#181818] p-2 rounded-xs border border-white/5">
              <div className="text-[10px] text-white/50 uppercase">Total URLs</div>
              <div className="text-sm font-bold text-white">{existingDataset.totalUrls}</div>
            </div>
            <div className="bg-[#181818] p-2 rounded-xs border border-white/5">
              <div className="text-[10px] text-[#D1FF00] uppercase">Opened</div>
              <div className="text-sm font-bold text-[#D1FF00]">{openedCount} ({percentOpened}%)</div>
            </div>
            <div className="bg-[#181818] p-2 rounded-xs border border-white/5">
              <div className="text-[10px] text-amber-400 uppercase">Remaining</div>
              <div className="text-sm font-bold text-amber-400">{remainingCount}</div>
            </div>
          </div>

          {/* Mini progress bar */}
          <div className="w-full bg-black h-1.5 rounded-2xs overflow-hidden border border-white/10 mt-1">
            <div
              className="bg-[#D1FF00] h-full"
              style={{ width: `${percentOpened}%` }}
            />
          </div>
        </div>

        <p className="text-xs text-white/70">
          How would you like to handle this import of <strong>{newRowCount} rows</strong>?
        </p>

        {/* Action Buttons */}
        <div className="flex flex-col sm:flex-row gap-2 pt-2">
          <button
            onClick={() => onOpenExisting(existingDataset)}
            className="flex-1 px-4 py-2.5 bg-[#D1FF00] hover:bg-white text-black font-extrabold uppercase tracking-wider text-xs rounded-xs transition-colors flex items-center justify-center space-x-1.5 shadow-[0_0_10px_rgba(209,255,0,0.3)]"
          >
            <span>Open Existing Dataset</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={onMerge}
            className="flex-1 px-3 py-2.5 bg-[#222] hover:bg-white/20 border border-white/20 text-white font-bold uppercase tracking-wider text-xs rounded-xs transition-colors flex items-center justify-center space-x-1.5"
            title="Append new URLs without resetting opened history"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#D1FF00]" />
            <span>Update / Merge</span>
          </button>

          <button
            onClick={onCancel}
            className="px-3 py-2.5 bg-transparent hover:bg-white/10 text-white/60 hover:text-white border border-white/10 font-bold uppercase tracking-wider text-xs rounded-xs transition-colors"
          >
            Cancel
          </button>
        </div>

      </div>
    </div>
  );
};
