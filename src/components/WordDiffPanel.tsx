import React from 'react';
import type { ScriptComparisonResult } from '../types/qc';

interface WordDiffPanelProps {
  comparison: ScriptComparisonResult;
  referenceScript: string;
}

export const WordDiffPanel: React.FC<WordDiffPanelProps> = ({
  comparison,
  referenceScript,
}) => {
  return (
    <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Transcript &amp; Script Alignment
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {comparison.hasReferenceScript
              ? 'Word-level comparison flagging omitted and hallucinated words against the ElevenLabs reference script.'
              : 'Verbatim audio transcription (no reference script supplied).'}
          </p>
        </div>

        {comparison.hasReferenceScript && comparison.wordAccuracyPct !== null && (
          <div className="flex items-center gap-4 text-xs font-mono">
            <span className="text-slate-600 dark:text-slate-300">
              Match: <strong className="text-slate-900 dark:text-slate-100">{comparison.wordAccuracyPct}%</strong>
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">/</span>
            <span className={comparison.missingWords.length > 0 ? 'text-red-600 dark:text-red-400 font-medium' : 'text-slate-500 dark:text-slate-400'}>
              Missing: {comparison.missingWords.length}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">/</span>
            <span className={comparison.addedWords.length > 0 ? 'text-amber-600 dark:text-amber-400 font-medium' : 'text-slate-500 dark:text-slate-400'}>
              Added: {comparison.addedWords.length}
            </span>
          </div>
        )}
      </div>

      {!comparison.hasReferenceScript ? (
        <div className="mt-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
            Heard Audio Transcript
          </div>
          <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800 rounded p-3">
            {comparison.transcribedText || 'No speech detected in audio.'}
          </p>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div>
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
              <span className="font-medium">Aligned Word Diff</span>
              <span className="font-mono">
                Legend: normal = match · <span className="text-red-600 dark:text-red-400 line-through">missing</span> ·{' '}
                <span className="text-amber-600 dark:text-amber-400 underline">+added</span>
              </span>
            </div>
            <div className="text-sm leading-7 p-3.5 rounded bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800 text-slate-800 dark:text-slate-200">
              {comparison.diffTokens.length === 0 ? (
                <span className="text-slate-400">No spoken words matched or transcribed.</span>
              ) : (
                comparison.diffTokens.map((tok, idx) => {
                  if (tok.type === 'match') {
                    return <span key={idx}>{tok.word} </span>;
                  }
                  if (tok.type === 'missing') {
                    return (
                      <span
                        key={idx}
                        className="text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/50 line-through px-1 rounded mx-0.5 font-medium"
                        title="Missing from audio"
                      >
                        {tok.word}
                      </span>
                    );
                  }
                  return (
                    <span
                      key={idx}
                      className="text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 underline decoration-amber-500 px-1 rounded mx-0.5 font-medium"
                      title="Added in audio (not in reference script)"
                    >
                      +{tok.word}
                    </span>
                  );
                })
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Missing Words ({comparison.missingWords.length})
              </div>
              {comparison.missingWords.length === 0 ? (
                <p className="text-xs text-emerald-700 dark:text-emerald-400">
                  ● None — all scripted words were spoken.
                </p>
              ) : (
                <p className="font-mono text-xs text-red-600 dark:text-red-400 leading-relaxed">
                  {comparison.missingWords.join(', ')}
                </p>
              )}
            </div>

            <div>
              <div className="text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Added / Hallucinated Words ({comparison.addedWords.length})
              </div>
              {comparison.addedWords.length === 0 ? (
                <p className="text-xs text-emerald-700 dark:text-emerald-400">
                  ● None — no extra words detected.
                </p>
              ) : (
                <p className="font-mono text-xs text-amber-600 dark:text-amber-400 leading-relaxed">
                  {comparison.addedWords.join(', ')}
                </p>
              )}
            </div>
          </div>

          <details className="text-xs text-slate-500 dark:text-slate-400 pt-1">
            <summary className="cursor-pointer hover:text-slate-700 dark:hover:text-slate-200">
              Show raw reference script &amp; verbatim audio transcript
            </summary>
            <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <div className="font-medium mb-1">Reference Script</div>
                <pre className="whitespace-pre-wrap font-mono text-[11px] p-2.5 rounded bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800">
                  {referenceScript}
                </pre>
              </div>
              <div>
                <div className="font-medium mb-1">Audio Transcript</div>
                <pre className="whitespace-pre-wrap font-mono text-[11px] p-2.5 rounded bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800">
                  {comparison.transcribedText}
                </pre>
              </div>
            </div>
          </details>
        </div>
      )}
    </section>
  );
};
