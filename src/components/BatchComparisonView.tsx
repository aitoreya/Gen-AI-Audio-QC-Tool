import React from 'react';
import { Download } from 'lucide-react';
import type { AudioSampleItem, MetricKey } from '../types/qc';

interface BatchComparisonViewProps {
  samples: AudioSampleItem[];
  onSelectSample: (id: string) => void;
  onExportCsv: () => void;
  onExportJson: () => void;
}

const COLUMNS: Array<{ key: MetricKey; short: string }> = [
  { key: 'emotionalAccuracy', short: 'Emotion' },
  { key: 'nonVerbalsAccuracy', short: 'Non-Verb' },
  { key: 'prosodyAccuracy', short: 'Prosody' },
  { key: 'pronunciationAccuracy', short: 'Pronun' },
  { key: 'audioGenerationAccuracy', short: 'Gen Match' },
  { key: 'speakerSimilarity', short: 'Spk Sim' },
  { key: 'accentCheck', short: 'Accent' },
  { key: 'backgroundNoise', short: 'Noise' },
  { key: 'speechSignalQuality', short: 'Signal' },
  { key: 'clicksAndPops', short: 'Clicks' },
];

export const BatchComparisonView: React.FC<BatchComparisonViewProps> = ({
  samples,
  onSelectSample,
  onExportCsv,
  onExportJson,
}) => {
  const completedCount = samples.filter((s) => s.report !== null).length;

  return (
    <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Batch Comparison Matrix
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {samples.length} audio file{samples.length === 1 ? '' : 's'} queued · {completedCount} audited
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={completedCount === 0}
            onClick={onExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            disabled={completedCount === 0}
            onClick={onExportJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
        </div>
      </div>

      {samples.length === 0 ? (
        <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          Upload one or more ElevenLabs V4 audio files in the left panel to compare QC runs across takes.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Audio File</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Overall</th>
                <th className="py-2.5 px-3 font-medium text-right">LUFS</th>
                <th className="py-2.5 px-3 font-medium text-right">Floor</th>
                {COLUMNS.map((c) => (
                  <th key={c.key} className="py-2.5 px-2.5 font-medium text-right whitespace-nowrap">
                    {c.short}
                  </th>
                ))}
                <th className="py-2.5 px-2.5 font-medium text-right whitespace-nowrap">Target Mean</th>
                <th className="py-2.5 px-3 font-medium text-right whitespace-nowrap">Word Diff</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {samples.map((item) => {
                const r = item.report;
                const tMean = r?.pronunciationDetails?.targetWordsAccuracyMean ?? null;
                return (
                  <tr
                    key={item.id}
                    onClick={() => onSelectSample(item.id)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 max-w-[200px] truncate">
                      {item.name}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {item.status === 'completed' && r ? (
                        <span
                          className={
                            r.verdict === 'Approved'
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : r.verdict === 'Needs Review'
                                ? 'text-amber-700 dark:text-amber-400 font-medium'
                                : 'text-red-600 dark:text-red-400 font-medium'
                          }
                        >
                          {r.verdict}
                        </span>
                      ) : item.status === 'analyzing' ? (
                        <span className="text-blue-600 dark:text-cyan-400">Auditing...</span>
                      ) : item.status === 'error' ? (
                        <span className="text-red-600 dark:text-red-400">Error</span>
                      ) : (
                        <span className="text-slate-400">Queued</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-right font-semibold text-slate-900 dark:text-slate-100">
                      {r ? r.overallScore.toFixed(1) : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-right text-slate-600 dark:text-slate-400">
                      {item.dsp ? item.dsp.integratedLufs.toFixed(1) : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-right text-slate-600 dark:text-slate-400">
                      {item.dsp ? item.dsp.noiseFloorLufs.toFixed(1) : '—'}
                    </td>
                    {COLUMNS.map((c) => {
                      const val = r?.metrics[c.key]?.score ?? null;
                      return (
                        <td
                          key={c.key}
                          className={`py-2.5 px-2.5 font-mono text-right ${
                            val === null
                              ? 'text-slate-400'
                              : val >= 4.0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : val >= 2.5
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {val !== null ? val.toFixed(1) : '—'}
                        </td>
                      );
                    })}
                    <td
                      className={`py-2.5 px-2.5 font-mono text-right ${
                        tMean === null
                          ? 'text-slate-400'
                          : tMean >= 4.0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : tMean >= 2.5
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {tMean !== null ? tMean.toFixed(1) : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-right whitespace-nowrap text-slate-600 dark:text-slate-400">
                      {r && r.scriptComparison.hasReferenceScript
                        ? `-${r.scriptComparison.missingWords.length} / +${r.scriptComparison.addedWords.length}`
                        : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
