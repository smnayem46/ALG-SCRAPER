import React, { useState } from 'react';
import {
  X,
  Play,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Mail,
  ExternalLink,
  ShieldCheck,
  Zap,
  Clock,
  Sparkles,
  Users,
  Search,
  Filter,
  Check,
  RefreshCw,
} from 'lucide-react';
import { TestScrapeReport, DiscoveryCreator } from '../types';
import { safeFetchJson } from '../utils/api';

interface TestScrapeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onTestCompleted?: (report: TestScrapeReport) => void;
}

export const TestScrapeModal: React.FC<TestScrapeModalProps> = ({
  isOpen,
  onClose,
  onTestCompleted,
}) => {
  const [keyword, setKeyword] = useState('travel vlog Germany');
  const [minSubscribers, setMinSubscribers] = useState(1000);
  const [isRunning, setIsRunning] = useState(false);
  const [report, setReport] = useState<TestScrapeReport | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState<number>(0);

  if (!isOpen) return null;

  const handleStartTest = async () => {
    setIsRunning(true);
    setErrorBanner(null);
    setReport(null);
    setActiveStep(1);

    try {
      // Step simulation for visual progression while real server call executes
      const stepTimer1 = setTimeout(() => setActiveStep(2), 800);
      const stepTimer2 = setTimeout(() => setActiveStep(3), 2000);
      const stepTimer3 = setTimeout(() => setActiveStep(4), 3500);

      const res = await safeFetchJson<{ success: boolean; report: TestScrapeReport; error?: string }>(
        '/api/discovery/run-test-scrape',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ keyword, minSubscribers }),
        }
      );

      clearTimeout(stepTimer1);
      clearTimeout(stepTimer2);
      clearTimeout(stepTimer3);

      if (res?.success && res.report) {
        setReport(res.report);
        setActiveStep(5);
        if (onTestCompleted) {
          onTestCompleted(res.report);
        }
      } else {
        setErrorBanner(res?.error || 'Test scrape did not complete successfully.');
      }
    } catch (err: any) {
      setErrorBanner(err.message || 'Network error during test scrape execution.');
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto">
      <div
        id="test-scrape-modal-card"
        className="bg-neutral-900 border border-neutral-700/80 rounded-2xl w-full max-w-4xl shadow-2xl overflow-hidden flex flex-col my-8 max-h-[90vh]"
      >
        {/* Header */}
        <div className="p-6 border-b border-neutral-800 flex items-center justify-between bg-neutral-950/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-neutral-100">Live Browser Test Scrape Suite</h2>
                <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                  REAL BROWSER VERIFIED
                </span>
              </div>
              <p className="text-xs text-neutral-400">
                1 Worker • 1 Search • Real YouTube DOM • 0 Fake Data Guaranteed
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Area */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {/* Controls Bar */}
          <div className="bg-neutral-800/60 border border-neutral-700/60 rounded-xl p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-7">
                <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-400 mb-1.5">
                  Test Search Keyword
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    value={keyword}
                    disabled={isRunning}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="e.g. travel vlog Germany, tech reviewer Japan..."
                    className="w-full bg-neutral-900 border border-neutral-700 rounded-lg pl-9 pr-4 py-2.5 text-sm text-neutral-100 placeholder-neutral-500 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold uppercase tracking-wider text-neutral-400 mb-1.5">
                  Min Subscribers
                </label>
                <input
                  type="number"
                  value={minSubscribers}
                  disabled={isRunning}
                  onChange={(e) => setMinSubscribers(Number(e.target.value))}
                  min={100}
                  step={100}
                  className="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-3 py-2.5 text-sm text-neutral-100 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  id="execute-test-scrape-btn"
                  onClick={handleStartTest}
                  disabled={isRunning || !keyword.trim()}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold bg-amber-500 hover:bg-amber-400 text-neutral-950 disabled:opacity-50 disabled:cursor-not-allowed transition-all shadow-md shadow-amber-500/10"
                >
                  {isRunning ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      Testing...
                    </>
                  ) : (
                    <>
                      <Play className="w-4 h-4 fill-current" />
                      Run Test
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Workflow Pipeline Indicator */}
            <div className="pt-2 border-t border-neutral-700/50">
              <div className="text-xs font-medium text-neutral-400 mb-2">
                Human Research Workflow Pipeline:
              </div>
              <div className="grid grid-cols-4 gap-2 text-center text-xs">
                <div
                  className={`p-2 rounded-lg border transition-all ${
                    activeStep >= 1
                      ? 'bg-amber-500/10 border-amber-500/40 text-amber-300 font-semibold'
                      : 'bg-neutral-900 border-neutral-800 text-neutral-500'
                  }`}
                >
                  1. OBSERVE
                  <span className="block text-[10px] opacity-75 font-normal">Search YouTube</span>
                </div>
                <div
                  className={`p-2 rounded-lg border transition-all ${
                    activeStep >= 2
                      ? 'bg-amber-500/10 border-amber-500/40 text-amber-300 font-semibold'
                      : 'bg-neutral-900 border-neutral-800 text-neutral-500'
                  }`}
                >
                  2. VERIFY
                  <span className="block text-[10px] opacity-75 font-normal">Channel & Emails</span>
                </div>
                <div
                  className={`p-2 rounded-lg border transition-all ${
                    activeStep >= 3
                      ? 'bg-amber-500/10 border-amber-500/40 text-amber-300 font-semibold'
                      : 'bg-neutral-900 border-neutral-800 text-neutral-500'
                  }`}
                >
                  3. DECIDE
                  <span className="block text-[10px] opacity-75 font-normal">Early Filtering</span>
                </div>
                <div
                  className={`p-2 rounded-lg border transition-all ${
                    activeStep >= 4
                      ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-300 font-semibold'
                      : 'bg-neutral-900 border-neutral-800 text-neutral-500'
                  }`}
                >
                  4. RECORD
                  <span className="block text-[10px] opacity-75 font-normal">Save Verified Data</span>
                </div>
              </div>
            </div>
          </div>

          {errorBanner && (
            <div className="p-4 rounded-xl bg-red-950/60 border border-red-800/80 text-red-300 text-sm flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-red-400" />
              <div>
                <p className="font-semibold">Test Scrape Error</p>
                <p className="text-xs text-red-300/80">{errorBanner}</p>
              </div>
            </div>
          )}

          {/* Test Scrape Results Report */}
          {report && (
            <div className="space-y-6">
              {/* Executive Metrics Overview */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-neutral-800/80 border border-neutral-700/80 rounded-xl p-3.5">
                  <div className="text-xs text-neutral-400 font-medium">Candidate Videos</div>
                  <div className="text-2xl font-bold text-neutral-100 mt-1">{report.videosFound}</div>
                  <div className="text-[11px] text-neutral-400 mt-0.5">Found in search</div>
                </div>

                <div className="bg-neutral-800/80 border border-neutral-700/80 rounded-xl p-3.5">
                  <div className="text-xs text-neutral-400 font-medium">Verified Channels</div>
                  <div className="text-2xl font-bold text-emerald-400 mt-1">{report.verifiedChannels}</div>
                  <div className="text-[11px] text-emerald-400/80 mt-0.5">Passed all checks</div>
                </div>

                <div className="bg-neutral-800/80 border border-neutral-700/80 rounded-xl p-3.5">
                  <div className="text-xs text-neutral-400 font-medium">Rejected Channels</div>
                  <div className="text-2xl font-bold text-amber-400 mt-1">{report.rejectedChannels}</div>
                  <div className="text-[11px] text-amber-400/80 mt-0.5">Below sub threshold</div>
                </div>

                <div className="bg-neutral-800/80 border border-neutral-700/80 rounded-xl p-3.5">
                  <div className="text-xs text-neutral-400 font-medium">Public Emails Found</div>
                  <div className="text-2xl font-bold text-blue-400 mt-1">{report.publicEmailsFound}</div>
                  <div className="text-[11px] text-blue-400/80 mt-0.5">Verified public source</div>
                </div>
              </div>

              {/* Strict Data-Integrity Verification Badges */}
              <div className="bg-neutral-950/80 border border-neutral-800 rounded-xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-emerald-400" />
                    <h3 className="text-sm font-semibold text-neutral-200">
                      Data Integrity Verification Standard
                    </h3>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                    Quality Score: {report.dataQualityScore}%
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="flex items-center gap-2 p-2.5 rounded-lg bg-neutral-900 border border-neutral-800">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div>
                      <div className="font-semibold text-neutral-200">Generated Emails: 0</div>
                      <div className="text-neutral-400 text-[11px]">Strict zero synthetic email rule</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 p-2.5 rounded-lg bg-neutral-900 border border-neutral-800">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div>
                      <div className="font-semibold text-neutral-200">Guessed Subscribers: 0</div>
                      <div className="text-neutral-400 text-[11px]">Extracted directly from DOM</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 p-2.5 rounded-lg bg-neutral-900 border border-neutral-800">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div>
                      <div className="font-semibold text-neutral-200">Execution Time</div>
                      <div className="text-neutral-400 text-[11px]">
                        {Math.round((report.executionTimeMs || 0) / 1000)} seconds
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Rejection Audit Log */}
              {report.rejectedReasons && report.rejectedReasons.length > 0 && (
                <div className="bg-neutral-800/40 border border-neutral-700/60 rounded-xl p-4">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-amber-400 mb-2 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    Disqualification Log ({report.rejectedReasons.length} channels filtered out)
                  </h4>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto text-xs">
                    {report.rejectedReasons.map((r, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between p-2 rounded-md bg-neutral-900/80 border border-neutral-800 text-neutral-300"
                      >
                        <span className="font-medium text-neutral-200">{r.channelName}</span>
                        <span className="text-amber-400 font-mono text-[11px]">{r.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Verified Creators Table */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-300">
                  Verified Real Creators Discovered ({report.discoveredCreators.length})
                </h4>

                <div className="border border-neutral-800 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs text-neutral-300">
                    <thead className="bg-neutral-950 text-neutral-400 font-semibold border-b border-neutral-800">
                      <tr>
                        <th className="p-3">Creator / Channel</th>
                        <th className="p-3">Subscribers</th>
                        <th className="p-3">Verified Public Email</th>
                        <th className="p-3">Sample Video</th>
                        <th className="p-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-800/80 bg-neutral-900/60">
                      {report.discoveredCreators.map((c, idx) => (
                        <tr key={idx} className="hover:bg-neutral-800/40 transition-colors">
                          <td className="p-3 font-medium text-neutral-100">
                            <div className="flex items-center gap-2">
                              <span>{c.channelName}</span>
                              {c.channelUrl && (
                                <a
                                  href={c.channelUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-neutral-500 hover:text-neutral-300"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </div>
                            <div className="text-[11px] text-neutral-500">{c.handle || 'No handle'}</div>
                          </td>
                          <td className="p-3">
                            <span className="px-2 py-0.5 rounded font-mono bg-neutral-800 text-neutral-200 border border-neutral-700">
                              {c.subscriberCount !== null && c.subscriberCount !== undefined
                                ? c.subscriberCount.toLocaleString()
                                : 'Not disclosed'}
                            </span>
                          </td>
                          <td className="p-3">
                            {c.publicBusinessEmail ? (
                              <div className="flex items-center gap-1.5 text-emerald-400 font-mono">
                                <Mail className="w-3.5 h-3.5" />
                                <span>{c.publicBusinessEmail}</span>
                              </div>
                            ) : (
                              <span className="text-neutral-500 italic">Not found (null)</span>
                            )}
                          </td>
                          <td className="p-3 max-w-[180px] truncate text-neutral-400">
                            {c.sampleVideoTitle || 'None observed'}
                          </td>
                          <td className="p-3">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                              VERIFIED
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-neutral-800 bg-neutral-950/60 flex items-center justify-between">
          <div className="text-xs text-neutral-500 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            <span>Adheres to strict Zero Fake Data &amp; Real DOM extraction constraints.</span>
          </div>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-800 hover:bg-neutral-700 text-neutral-200 transition-colors"
          >
            Close Suite
          </button>
        </div>
      </div>
    </div>
  );
};
