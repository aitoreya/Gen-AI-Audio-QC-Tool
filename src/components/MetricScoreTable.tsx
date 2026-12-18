import React from 'react';
import type { DspMetrics, MetricKey, QcReport } from '../types/qc';
import { formatTimeSec } from '../utils/audioDsp';

interface MetricScoreTableProps {
  report: QcReport;
  dsp: DspMetrics | null;
  onSeekTo: (timeSec: number) => void;
}

const ORDERED_KEYS: Array<{
  key: MetricKey;
  indexLabel: string;
  requirementHint: string;
}> = [
  { key: 'emotionalAccuracy', indexLabel: '01', requirementHint: 'Reference script' },
  { key: 'nonVerbalsAccuracy', indexLabel: '02', requirementHint: 'Reference script' },
  { key: 'prosodyAccuracy', indexLabel: '03', requirementHint: 'Reference script' },
  { key: 'pronunciationAccuracy', indexLabel: '04', requirementHint: 'Reference script' },
  { key: 'audioGenerationAccuracy', indexLabel: '05', requirementHint: 'Reference script' },
  { key: 'speakerSimilarity', indexLabel: '06', requirementHint: 'Reference audio' },
  { key: 'accentCheck', indexLabel: '07', requirementHint: 'Standalone / Ref audio' },
  { key: 'backgroundNoise', indexLabel: '08', requirementHint: 'Standalone (-60 to -20 LUFS)' },
  { key: 'speechSignalQuality', indexLabel: '09', requirementHint: 'Standalone (~ -16 LUFS)' },
  { key: 'clicksAndPops', indexLabel: '10', requirementHint: 'Standalone transient audit' },
];

function StatusGlyph({ status }: { status: 'pass' | 'warn' | 'fail' | 'skipped' }) {
  if (status === 'pass') {
    return <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">● Pass</span>;
  }
  if (status === 'warn') {
    return <span className="text-xs font-medium text-amber-700 dark:text-amber-400">▲ Review</span>;
  }
  if (status === 'fail') {
    return <span className="text-xs font-medium text-red-600 dark:text-red-400">✖ Fail</span>;
  }
  return <span className="text-xs font-medium text-slate-400 dark:text-slate-500">— Skipped</span>;
}

export const MetricScoreTable: React.FC<MetricScoreTableProps> = ({
  report,
  dsp,
  onSeekTo,
}) => {
  return (
    <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            10-Dimension QC Breakdown
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Calibrated 0.0–5.0 rubric scores combining auditory inspection with ITU-R BS.1770 DSP telemetry.
          </p>
        </div>
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
          Model: {report.modelUsed}
        </span>
      </div>

      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {ORDERED_KEYS.map(({ key, indexLabel, requirementHint }) => {
          const metric = report.metrics[key];
          if (!metric) return null;
          const pct = metric.score !== null ? (metric.score / 5) * 100 : 0;

          const barColor =
            metric.status === 'pass'
              ? 'bg-emerald-600 dark:bg-emerald-500'
              : metric.status === 'warn'
                ? 'bg-amber-500'
                : metric.status === 'fail'
                  ? 'bg-red-600'
                  : 'bg-slate-300 dark:bg-slate-700';

          return (
            <div key={key} className="px-5 py-4">
              <div className="grid grid-cols-1 md:grid-cols-[240px_140px_1fr] gap-4 items-start">
                {/* Dimension Name & Scope */}
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-xs text-slate-400 dark:text-slate-500">
                      {indexLabel}.
                    </span>
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {metric.label}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 pl-6">
                    {requirementHint}
                  </div>
                </div>

                {/* Score Bar & Status */}
                <div>
                  <div className="flex items-baseline justify-between gap-2 mb-1.5">
                    <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {metric.score !== null ? `${metric.score.toFixed(1)} / 5.0` : 'N/A'}
                    </span>
                    <StatusGlyph status={metric.status} />
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                {/* Diagnostic Summary, Telemetry Anchors & Findings */}
                <div className="text-sm text-slate-700 dark:text-slate-300 space-y-2">
                  <p className="leading-relaxed">{metric.summary}</p>

                  {key === 'pronunciationAccuracy' &&
                    report.pronunciationDetails &&
                    report.pronunciationDetails.targetWordBreakdowns.length > 0 && (
                      <div className="font-mono text-xs text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
                        <span>
                          A. General:{' '}
                          <strong className="text-slate-900 dark:text-slate-100">
                            {report.pronunciationDetails.generalScore !== null
                              ? report.pronunciationDetails.generalScore.toFixed(1)
                              : 'N/A'}
                          </strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          B. Target IPA:{' '}
                          <strong className="text-slate-900 dark:text-slate-100">
                            {report.pronunciationDetails.targetWordsIpaScore !== null
                              ? report.pronunciationDetails.targetWordsIpaScore.toFixed(1)
                              : 'N/A'}
                          </strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          C. Target Ref:{' '}
                          <strong className="text-slate-900 dark:text-slate-100">
                            {report.pronunciationDetails.targetWordsReferenceScore !== null
                              ? report.pronunciationDetails.targetWordsReferenceScore.toFixed(1)
                              : 'N/A'}
                          </strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          D. Target Mean:{' '}
                          <strong className="text-slate-900 dark:text-slate-100">
                            {report.pronunciationDetails.targetWordsAccuracyMean !== null
                              ? report.pronunciationDetails.targetWordsAccuracyMean.toFixed(1)
                              : 'N/A'}
                          </strong>
                        </span>
                      </div>
                    )}

                  {key === 'accentCheck' && (
                    <div className="font-mono text-xs text-slate-600 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
                      <span>Detected: <strong className="text-slate-900 dark:text-slate-100">{report.accentAnalysis.detectedAccent}</strong></span>
                      <span aria-hidden="true">·</span>
                      <span>Consistency: <strong className="text-slate-900 dark:text-slate-100">{report.accentAnalysis.consistency}</strong></span>
                      {report.accentAnalysis.matchesReferenceAccent !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            Ref Match:{' '}
                            <strong className={report.accentAnalysis.matchesReferenceAccent ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                              {report.accentAnalysis.matchesReferenceAccent ? 'Matched' : 'Mismatch'}
                            </strong>
                          </span>
                        </>
                      )}
                    </div>
                  )}

                  {key === 'backgroundNoise' && dsp && (
                    <div className="font-mono text-xs text-slate-600 dark:text-slate-400">
                      Measured Noise Floor: <strong className="text-slate-900 dark:text-slate-100">{dsp.noiseFloorLufs} LUFS</strong>{' '}
                      ({dsp.noiseFloorMethod.replace('_', ' ')}) · Anchor: ≤ -60 LUFS = 5.0 / ≥ -20 LUFS = 0.0
                    </div>
                  )}

                  {key === 'speechSignalQuality' && dsp && (
                    <div className="font-mono text-xs text-slate-600 dark:text-slate-400">
                      Integrated Speech: <strong className="text-slate-900 dark:text-slate-100">{dsp.integratedLufs} LUFS</strong> (Target -16.0) ·
                      Peak: <strong className="text-slate-900 dark:text-slate-100">{dsp.truePeakDb} dBTP</strong> ·
                      Bandwidth: <strong className="text-slate-900 dark:text-slate-100">{(dsp.highFreqCutoffHz / 1000).toFixed(1)} kHz</strong>
                    </div>
                  )}

                  {metric.findings.length > 0 && (
                    <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400 list-disc pl-4">
                      {metric.findings.map((finding, fIdx) => (
                        <li key={fIdx}>{finding}</li>
                      ))}
                    </ul>
                  )}

                  {metric.timestamps.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">Seek to event:</span>
                      {metric.timestamps.map((ts, tIdx) => (
                        <button
                          key={tIdx}
                          type="button"
                          onClick={() => onSeekTo(ts.timeSec)}
                          className={`font-mono px-1.5 py-0.5 rounded border transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 ${
                            ts.severity === 'critical'
                              ? 'border-red-300 dark:border-red-800 text-red-700 dark:text-red-400'
                              : ts.severity === 'warn'
                                ? 'border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-400'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {formatTimeSec(ts.timeSec)} — {ts.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
