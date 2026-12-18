import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Download } from 'lucide-react';
import type { PronunciationDetails } from '../types/qc';
import { formatTimeSec } from '../utils/audioDsp';

interface PronunciationBreakdownPanelProps {
  details: PronunciationDetails;
  onSeekTo: (timeSec: number) => void;
  sampleName?: string;
  modelUsed?: string;
  analyzedAt?: string;
}

function fmtScore(score: number | null): string {
  return score !== null && score !== undefined ? score.toFixed(1) : 'N/A';
}

function scoreColorClass(score: number | null): string {
  if (score === null || score === undefined) return 'text-slate-400 dark:text-slate-500';
  if (score >= 4.0) return 'text-emerald-700 dark:text-emerald-400';
  if (score >= 2.5) return 'text-amber-700 dark:text-amber-400';
  return 'text-red-600 dark:text-red-400';
}

export const PronunciationBreakdownPanel: React.FC<PronunciationBreakdownPanelProps> = ({
  details,
  onSeekTo,
  sampleName,
  modelUsed,
  analyzedAt,
}) => {
  const [expandedWords, setExpandedWords] = useState<Record<string, boolean>>({});

  if (!details || details.targetWordBreakdowns.length === 0) {
    return null;
  }

  const toggleWord = (word: string) => {
    setExpandedWords((prev) => ({
      ...prev,
      [word]: prev[word] === undefined ? false : !prev[word],
    }));
  };

  const handleDownloadJson = () => {
    const payload = {
      fileName: sampleName || null,
      modelUsed: modelUsed || null,
      analyzedAt: analyzedAt || new Date().toISOString(),
      pronunciationSummaryScores: {
        A_generalPronunciation: details.generalScore,
        B_targetWordsIpaScore: details.targetWordsIpaScore,
        C_targetWordsReferenceScore: details.targetWordsReferenceScore,
        D_targetWordsAccuracyMean: details.targetWordsAccuracyMean,
        combinedPronunciationScore: details.combinedPronunciationScore,
      },
      targetWordBreakdowns: details.targetWordBreakdowns,
    };

    const baseName = sampleName
      ? sampleName.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_')
      : 'audio';
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}-pronunciation-breakdown-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Pronunciation Reference Breakdown (A–D)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Instance-level verification of Target Words against user-defined IPA spellings and uploaded Reference Audio variations.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {details.combinedPronunciationScore !== null && (
            <div className="font-mono text-xs text-slate-600 dark:text-slate-300">
              Combined Overall Axis:{' '}
              <strong className={scoreColorClass(details.combinedPronunciationScore)}>
                {fmtScore(details.combinedPronunciationScore)} / 5.0
              </strong>
            </div>
          )}
          <button
            type="button"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download JSON
          </button>
        </div>
      </div>

      {/* 4-column A-D Score Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 border-b border-slate-200 dark:border-slate-800 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            A. General Pronunciation
          </div>
          <div className={`font-mono text-2xl font-semibold mt-1 ${scoreColorClass(details.generalScore)}`}>
            {fmtScore(details.generalScore)}
            {details.generalScore !== null && (
              <span className="text-xs font-normal text-slate-400 ml-1">/ 5.0</span>
            )}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Full-utterance general baseline
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            B. Target Words IPA Score
          </div>
          <div className={`font-mono text-2xl font-semibold mt-1 ${scoreColorClass(details.targetWordsIpaScore)}`}>
            {fmtScore(details.targetWordsIpaScore)}
            {details.targetWordsIpaScore !== null && (
              <span className="text-xs font-normal text-slate-400 ml-1">/ 5.0</span>
            )}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Adherence to defined IPA strings
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            C. Target Words Reference
          </div>
          <div className={`font-mono text-2xl font-semibold mt-1 ${scoreColorClass(details.targetWordsReferenceScore)}`}>
            {fmtScore(details.targetWordsReferenceScore)}
            {details.targetWordsReferenceScore !== null && (
              <span className="text-xs font-normal text-slate-400 ml-1">/ 5.0</span>
            )}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Match across uploaded variations
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            D. Target Words Accuracy Mean
          </div>
          <div className={`font-mono text-2xl font-semibold mt-1 ${scoreColorClass(details.targetWordsAccuracyMean)}`}>
            {fmtScore(details.targetWordsAccuracyMean)}
            {details.targetWordsAccuracyMean !== null && (
              <span className="text-xs font-normal text-slate-400 ml-1">/ 5.0</span>
            )}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Average of B (IPA) &amp; C (Reference)
          </div>
        </div>
      </div>

      {/* Per-Target-Word Rows */}
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {details.targetWordBreakdowns.map((item, wIdx) => {
          const isOpen = expandedWords[item.word] !== false; // default expanded for full visibility
          return (
            <div key={`${item.word}-${wIdx}`} className="px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => toggleWord(item.word)}
                  className="flex items-center gap-2 text-left group"
                >
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200" />
                  )}
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {item.word}
                  </span>
                  {item.ipa && (
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                      {item.ipa}
                    </span>
                  )}
                </button>

                <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
                  <span className="text-slate-500 dark:text-slate-400">
                    Script: <strong className="text-slate-800 dark:text-slate-200">{item.scriptOccurrences}</strong>
                    {' · '}
                    Audio: <strong className="text-slate-800 dark:text-slate-200">{item.audioOccurrences}</strong>
                  </span>
                  <span>
                    IPA:{' '}
                    <strong className={scoreColorClass(item.wordIpaScore)}>
                      {fmtScore(item.wordIpaScore)}
                    </strong>
                  </span>
                  <span>
                    Ref:{' '}
                    <strong className={scoreColorClass(item.wordReferenceScore)}>
                      {fmtScore(item.wordReferenceScore)}
                    </strong>
                  </span>
                  <span>
                    Mean:{' '}
                    <strong className={scoreColorClass(item.wordMeanScore)}>
                      {fmtScore(item.wordMeanScore)}
                    </strong>
                  </span>
                </div>
              </div>

              {item.notes && (
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1.5 pl-6">
                  {item.notes}
                </p>
              )}

              {isOpen && item.instances.length > 0 && (
                <div className="mt-3 pl-6 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-3 font-medium">Instance</th>
                        <th className="py-2 pr-3 font-medium">Heard Context</th>
                        <th className="py-2 pr-3 font-medium text-right">IPA Score</th>
                        <th className="py-2 pr-3 font-medium">Matched Variation</th>
                        <th className="py-2 pr-3 font-medium text-right">Ref Score</th>
                        <th className="py-2 font-medium">Per-Variation Scores</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {item.instances.map((inst) => (
                        <tr key={inst.instanceIndex} className="align-top">
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onSeekTo(inst.timeSec)}
                              className="font-mono text-blue-600 dark:text-cyan-400 hover:underline"
                              title="Seek audio player to this occurrence"
                            >
                              #{inst.instanceIndex} · {formatTimeSec(inst.timeSec)}
                            </button>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-700 dark:text-slate-300 max-w-[200px]">
                            <div>&ldquo;{inst.spokenContext}&rdquo;</div>
                            {inst.ipaNotes && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {inst.ipaNotes}
                              </div>
                            )}
                          </td>
                          <td className={`py-2.5 pr-3 font-mono text-right font-semibold ${scoreColorClass(inst.ipaScore)}`}>
                            {fmtScore(inst.ipaScore)}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {inst.matchedVariationName || '—'}
                          </td>
                          <td className={`py-2.5 pr-3 font-mono text-right font-semibold ${scoreColorClass(inst.instanceReferenceScore)}`}>
                            {fmtScore(inst.instanceReferenceScore)}
                          </td>
                          <td className="py-2.5 text-slate-600 dark:text-slate-400">
                            {inst.variationScores.length === 0 ? (
                              <span>No audio variations uploaded</span>
                            ) : (
                              <div className="space-y-0.5 font-mono text-[11px]">
                                {inst.variationScores.map((vs, vIdx) => (
                                  <div key={vIdx}>
                                    <span className="text-slate-700 dark:text-slate-300">
                                      {vs.variationName}:
                                    </span>{' '}
                                    <strong className={scoreColorClass(vs.score)}>
                                      {vs.score.toFixed(1)}
                                    </strong>
                                    {vs.notes ? ` — ${vs.notes}` : ''}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
