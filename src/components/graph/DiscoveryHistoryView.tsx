import React, { useState, useEffect } from 'react';
import { GraphDiscoveryRun } from '../../types';
import { safeFetchJson } from '../../utils/api';
import {
  History,
  Play,
  CheckCircle2,
  XCircle,
  Clock,
  Download,
  Filter,
  RefreshCw,
  Users,
  Key,
  Layers,
} from 'lucide-react';

interface DiscoveryHistoryViewProps {
  onSelectRun: (runId: string | null) => void;
  activeRunId?: string | null;
}

export const DiscoveryHistoryView: React.FC<DiscoveryHistoryViewProps> = ({
  onSelectRun,
  activeRunId,
}) => {
  const [runs, setRuns] = useState<GraphDiscoveryRun[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchRuns = async () => {
    try {
      setLoading(true);
      const data = await safeFetchJson<{ success: boolean; runs: GraphDiscoveryRun[] }>('/api/discovery/graph/runs');
      if (data?.success) {
        setRuns(data.runs || []);
      }
    } catch (err) {
      console.error('Error fetching discovery runs:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleResumeRun = async (runId: string) => {
    try {
      const data = await safeFetchJson<{ success: boolean }>('/api/discovery/recovery/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId }),
      });
      if (data?.success) {
        fetchRuns();
        onSelectRun(runId);
      }
    } catch (err) {
      console.error('Failed to resume run:', err);
    }
  };

  useEffect(() => {
    fetchRuns();
  }, []);

  const renderStatusBadge = (status: string) => {
    switch (status) {
      case 'Completed':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
            <CheckCircle2 className="w-3 h-3" />
            Completed
          </span>
        );
      case 'Running':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-400 border border-blue-500/20 animate-pulse">
            <Play className="w-3 h-3 fill-current" />
            Running
          </span>
        );
      case 'Interrupted':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/40 animate-pulse">
            <Clock className="w-3 h-3 text-amber-400" />
            Interrupted
          </span>
        );
      case 'Paused':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-yellow-500/10 text-yellow-400 border border-yellow-500/20">
            <Clock className="w-3 h-3" />
            Paused
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-zinc-800 text-zinc-400 border border-zinc-700">
            {status}
          </span>
        );
    }
  };

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <History className="w-4 h-4 text-[#D1FF00]" />
            Graph Discovery Run History
          </h3>
          <p className="text-xs text-zinc-400">
            Track past discovery execution runs, keywords processed, and yield statistics.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {activeRunId && (
            <button
              onClick={() => onSelectRun(null)}
              className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-300 font-semibold rounded-lg transition-colors border border-zinc-700"
            >
              Show All Runs
            </button>
          )}

          <button
            onClick={fetchRuns}
            className="p-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg transition-colors border border-zinc-700"
            title="Refresh History"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Runs Table */}
      <div className="border border-zinc-800 rounded-lg overflow-x-auto">
        <table className="w-full text-left text-xs text-zinc-300">
          <thead className="bg-zinc-950 text-zinc-400 font-semibold border-b border-zinc-800 uppercase tracking-wider">
            <tr>
              <th className="py-3 px-4">Run ID</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4">Start Time</th>
              <th className="py-3 px-4">Keywords (Done/Total)</th>
              <th className="py-3 px-4">Total Channels</th>
              <th className="py-3 px-4">Unique Channels</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60 bg-zinc-900/40">
            {runs.length > 0 ? (
              runs.map((run) => {
                const isSelected = activeRunId === run.runId;
                return (
                  <tr
                    key={run.runId}
                    className={`hover:bg-zinc-800/40 transition-colors ${
                      isSelected ? 'bg-[#D1FF00]/5 border-l-2 border-l-[#D1FF00]' : ''
                    }`}
                  >
                    <td className="py-3 px-4 font-mono font-bold text-white">
                      {run.runId}
                    </td>
                    <td className="py-3 px-4">{renderStatusBadge(run.status)}</td>
                    <td className="py-3 px-4 text-zinc-400 font-mono text-[11px]">
                      {new Date(run.startTime).toLocaleString()}
                    </td>
                    <td className="py-3 px-4 font-mono">
                      <span className="text-white font-bold">{run.completedKeywords}</span> /{' '}
                      <span className="text-zinc-400">{run.totalKeywords}</span>
                    </td>
                    <td className="py-3 px-4 font-mono">{run.totalChannelsFound || 0}</td>
                    <td className="py-3 px-4 font-mono font-bold text-[#D1FF00]">
                      {run.uniqueChannelsFound || 0}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {(run.status === 'Interrupted' || run.status === 'Paused') && (
                          <button
                            onClick={() => handleResumeRun(run.runId)}
                            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-[#D1FF00] hover:bg-[#bce600] text-black transition-colors flex items-center gap-1 shadow-md shadow-[#D1FF00]/10"
                            title="Resume this run from persistent checkpoint"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            Resume Run
                          </button>
                        )}

                        <button
                          onClick={() => onSelectRun(run.runId)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border ${
                            isSelected
                              ? 'bg-[#D1FF00] text-black border-[#D1FF00]'
                              : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border-zinc-700'
                          }`}
                        >
                          {isSelected ? 'Active Filter' : 'Filter Stats'}
                        </button>

                        <a
                          href={`/api/discovery/graph/export?format=csv&runId=${run.runId}`}
                          className="p-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg transition-colors border border-zinc-700"
                          title="Export Run CSV"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={7} className="py-8 text-center text-zinc-500 italic">
                  {loading ? 'Loading discovery runs history...' : 'No discovery runs executed yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
