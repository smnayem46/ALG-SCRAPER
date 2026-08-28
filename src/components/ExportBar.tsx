import React, { useState, useEffect } from 'react';
import { Download, FileSpreadsheet, Copy, Check, FileText, Table, ExternalLink, Loader2, Sparkles, UserCheck, LogOut } from 'lucide-react';
import { YouTubeVideo } from '../types';
import { downloadCsvFile, generateCsvString, generateTsvString, generateMarkdownLinks } from '../utils/csvExporter';
import { initAuth, googleSignIn, getAccessToken, getCurrentUser, logoutGoogle } from '../lib/googleAuth';
import { createGoogleSheetWithVideos, CreateSheetResult } from '../services/googleSheetsService';
import { User } from 'firebase/auth';

interface ExportBarProps {
  videos: YouTubeVideo[];
  selectedVideos: YouTubeVideo[];
}

export const ExportBar: React.FC<ExportBarProps> = ({ videos, selectedVideos }) => {
  const [copiedSheets, setCopiedSheets] = useState(false);
  const [copiedCsv, setCopiedCsv] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);

  // Google OAuth state
  const [user, setUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isExportingSheet, setIsExportingSheet] = useState(false);
  const [createdSheetResult, setCreatedSheetResult] = useState<CreateSheetResult | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);

  const targetVideos = selectedVideos.length > 0 ? selectedVideos : videos;

  useEffect(() => {
    initAuth(
      (currentUser) => {
        setUser(currentUser);
      },
      () => {
        setUser(null);
      }
    );
  }, []);

  const handleDownloadCsv = () => {
    if (targetVideos.length === 0) return;
    const filename = `google_sheets_youtube_export_${new Date().toISOString().split('T')[0]}.csv`;
    downloadCsvFile(targetVideos, filename);
  };

  const handleCopyGoogleSheets = () => {
    if (targetVideos.length === 0) return;
    const tsvStr = generateTsvString(targetVideos);
    navigator.clipboard.writeText(tsvStr);
    setCopiedSheets(true);
    setTimeout(() => setCopiedSheets(false), 2000);
  };

  const handleCopyCsvText = () => {
    if (targetVideos.length === 0) return;
    const csvStr = generateCsvString(targetVideos);
    navigator.clipboard.writeText(csvStr);
    setCopiedCsv(true);
    setTimeout(() => setCopiedCsv(false), 2000);
  };

  const handleCopyMarkdown = () => {
    if (targetVideos.length === 0) return;
    const mdStr = generateMarkdownLinks(targetVideos);
    navigator.clipboard.writeText(mdStr);
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 2000);
  };

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setExportError(null);
    try {
      const res = await googleSignIn();
      if (res) {
        setUser(res.user);
      }
    } catch (err: any) {
      console.error('Login error:', err);
      setExportError(err.message || 'Failed to sign in with Google');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await logoutGoogle();
    setUser(null);
    setCreatedSheetResult(null);
  };

  const initiateCreateSheet = () => {
    if (targetVideos.length === 0) return;
    setExportError(null);
    // Mandatory user confirmation dialog before creating file in Google Drive
    setShowConfirmDialog(true);
  };

  const executeCreateGoogleSheet = async () => {
    setShowConfirmDialog(false);
    setIsExportingSheet(true);
    setExportError(null);

    try {
      let token = await getAccessToken();
      if (!token) {
        const signRes = await googleSignIn();
        if (signRes) {
          token = signRes.accessToken;
          setUser(signRes.user);
        }
      }

      if (!token) {
        throw new Error('Please sign in with Google to create spreadsheets in your Google Drive.');
      }

      const result = await createGoogleSheetWithVideos(token, targetVideos);
      setCreatedSheetResult(result);
    } catch (err: any) {
      console.error('Export to Google Sheets error:', err);
      setExportError(err.message || 'Error creating Google Sheet in your Drive');
    } finally {
      setIsExportingSheet(false);
    }
  };

  return (
    <div className="bg-[#0A0A0A] border border-white/10 rounded-sm p-5 text-white shadow-2xl space-y-4 font-mono">
      
      {/* Top Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-white/10">
        <div className="flex items-center space-x-3">
          <div className="p-2 bg-[#D1FF00]/10 border border-[#D1FF00]/30 rounded-sm">
            <FileSpreadsheet className="w-6 h-6 text-[#D1FF00]" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                Google Sheets Direct Export
              </h3>
              <span className="px-1.5 py-0.5 text-[9px] bg-[#D1FF00] text-black font-extrabold uppercase rounded-xs">
                Col A = Channel Link
              </span>
            </div>
            <p className="text-[11px] text-white/50 mt-0.5">
              Column structure: <strong>Col A:</strong> Channel Link | <strong>Col B:</strong> Channel Name | <strong>Col C:</strong> Contact Email | <strong>Col D:</strong> Niche | <strong>Col E:</strong> Subscribers | <strong>Col F:</strong> Title...
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          
          {/* User Sign In Status */}
          {user ? (
            <div className="flex items-center space-x-2 bg-[#111] border border-white/10 px-2.5 py-1.5 rounded-sm text-xs">
              <UserCheck className="w-3.5 h-3.5 text-[#D1FF00]" />
              <span className="text-white/80 max-w-[140px] truncate">{user.email || user.displayName || 'Google Account'}</span>
              <button
                onClick={handleLogout}
                className="text-white/40 hover:text-white ml-1 p-0.5"
                title="Sign Out Google Account"
              >
                <LogOut className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <button
              onClick={handleLogin}
              disabled={isLoggingIn}
              className="gsi-material-button text-xs py-1 px-3 border border-white/20 bg-white text-black hover:bg-[#D1FF00] transition-colors rounded-sm font-bold flex items-center space-x-2"
              title="Sign in with Google to create spreadsheet directly in Drive"
            >
              <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" className="w-4 h-4 shrink-0">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"></path>
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"></path>
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"></path>
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"></path>
              </svg>
              <span>{isLoggingIn ? 'Signing In...' : 'Sign in with Google'}</span>
            </button>
          )}

          {/* Export Directly to Google Sheets Button */}
          <button
            onClick={user ? initiateCreateSheet : handleLogin}
            disabled={targetVideos.length === 0 || isExportingSheet}
            className="px-4 py-2 bg-[#D1FF00] hover:bg-white disabled:opacity-50 text-black font-extrabold uppercase tracking-wider text-xs rounded-sm shadow-lg transition-all flex items-center justify-center space-x-2"
          >
            {isExportingSheet ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-black" />
                <span>Creating Sheet...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4 text-black" />
                <span>Export to Google Sheets ({targetVideos.length})</span>
              </>
            )}
          </button>

          {/* Copy TSV for Paste */}
          <button
            onClick={handleCopyGoogleSheets}
            disabled={targetVideos.length === 0}
            className="px-3.5 py-2 bg-[#111] hover:bg-white/10 border border-white/20 text-white font-bold uppercase tracking-wider text-xs rounded-sm transition-all flex items-center justify-center space-x-1.5"
            title="Copy formatted TSV rows for quick copy-pasting into existing Google Sheets"
          >
            {copiedSheets ? <Check className="w-4 h-4 text-[#D1FF00]" /> : <Table className="w-4 h-4" />}
            <span>{copiedSheets ? 'Pasted Rows Copied!' : 'Copy TSV'}</span>
          </button>

          {/* Download CSV */}
          <button
            onClick={handleDownloadCsv}
            disabled={targetVideos.length === 0}
            className="px-3.5 py-2 bg-[#111] hover:bg-white/10 border border-white/20 text-white font-bold uppercase tracking-wider text-xs rounded-sm transition-all flex items-center justify-center space-x-1.5"
            title="Download CSV file formatted for Google Sheets import"
          >
            <Download className="w-4 h-4 text-white" />
            <span>Download CSV</span>
          </button>
        </div>
      </div>

      {/* Created Sheet Success Banner */}
      {createdSheetResult && (
        <div className="p-3.5 bg-[#D1FF00]/10 border border-[#D1FF00]/40 rounded-sm text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-in">
          <div className="flex items-center space-x-2">
            <Check className="w-5 h-5 text-[#D1FF00] shrink-0" />
            <div>
              <p className="font-bold text-white">
                Google Sheet Created: <span className="text-[#D1FF00]">{createdSheetResult.title}</span>
              </p>
              <p className="text-[11px] text-white/60">
                Successfully exported {createdSheetResult.rowsExported} videos into your Google Drive! Column A contains Channel Links.
              </p>
            </div>
          </div>
          <a
            href={createdSheetResult.spreadsheetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="px-4 py-2 bg-[#D1FF00] hover:bg-white text-black font-extrabold uppercase tracking-wider text-xs rounded-sm flex items-center justify-center space-x-2 shrink-0 transition-colors"
          >
            <span>Open in Google Sheets</span>
            <ExternalLink className="w-3.5 h-3.5 text-black" />
          </a>
        </div>
      )}

      {/* Export Error Notice */}
      {exportError && (
        <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-sm text-xs text-red-300">
          <strong>Export Notice:</strong> {exportError}
        </div>
      )}

      {/* Secondary Quick Options */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs pt-1">
        <div className="text-white/40 uppercase tracking-wider">
          Export Scope: <strong className="text-white">{selectedVideos.length > 0 ? `${selectedVideos.length} Selected Videos` : `All ${videos.length} Processed Videos`}</strong>
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={handleCopyCsvText}
            disabled={targetVideos.length === 0}
            className="px-3 py-1.5 bg-[#111] hover:bg-white/10 border border-white/10 text-white font-bold uppercase tracking-wider rounded-sm transition-colors flex items-center space-x-1.5"
          >
            {copiedCsv ? <Check className="w-3.5 h-3.5 text-[#D1FF00]" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedCsv ? 'Raw CSV Copied!' : 'Copy CSV Text'}</span>
          </button>

          <button
            onClick={handleCopyMarkdown}
            disabled={targetVideos.length === 0}
            className="px-3 py-1.5 bg-[#111] hover:bg-white/10 border border-white/10 text-white font-bold uppercase tracking-wider rounded-sm transition-colors flex items-center space-x-1.5"
          >
            {copiedMd ? <Check className="w-3.5 h-3.5 text-[#D1FF00]" /> : <FileText className="w-3.5 h-3.5 text-[#D1FF00]" />}
            <span>{copiedMd ? 'Markdown Copied!' : 'Copy Markdown'}</span>
          </button>
        </div>
      </div>

      {/* User Confirmation Dialog for Creating File in Google Drive */}
      {showConfirmDialog && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-[#111] border border-white/20 rounded-sm max-w-md w-full p-6 space-y-4 font-mono shadow-2xl">
            <div className="flex items-center space-x-3">
              <FileSpreadsheet className="w-6 h-6 text-[#D1FF00]" />
              <h3 className="text-sm font-bold uppercase text-white tracking-wider">
                Confirm Google Sheet Creation
              </h3>
            </div>
            
            <p className="text-xs text-white/80 leading-relaxed">
              Create a new Google Spreadsheet titled <strong>"YouTube Scraper Export - {new Date().toISOString().split('T')[0]}"</strong> with <strong>{targetVideos.length} video records</strong> in your Google Drive account?
            </p>

            <div className="bg-[#000] p-3 border border-white/10 rounded-xs text-[11px] text-white/60 space-y-1">
              <div>• <strong>Column A:</strong> Channel Link (YouTube Channel URL)</div>
              <div>• <strong>Column B-E:</strong> Channel Name, Contact Email, Niche, Subscribers</div>
              <div>• <strong>Column F-O:</strong> Video Title, URL, Views, Category Tier, Date, etc.</div>
            </div>

            <div className="flex items-center justify-end space-x-3 pt-2">
              <button
                onClick={() => setShowConfirmDialog(false)}
                className="px-4 py-2 bg-white/10 hover:bg-white/20 text-white text-xs font-bold uppercase rounded-sm transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={executeCreateGoogleSheet}
                className="px-4 py-2 bg-[#D1FF00] hover:bg-white text-black text-xs font-extrabold uppercase rounded-sm shadow-md transition-colors flex items-center space-x-1.5"
              >
                <span>Confirm & Create Sheet</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
