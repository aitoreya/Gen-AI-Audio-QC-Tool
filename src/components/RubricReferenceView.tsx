import React from 'react';

const RUBRIC_ROWS = [
  {
    id: '01',
    name: 'Emotional Accuracy',
    requires: 'Reference Script',
    five: 'Delivery conveys the exact emotional intent, tone, and intensity implied by the script.',
    zero: 'Flat, robotic, or completely mismatched emotional delivery.',
  },
  {
    id: '02',
    name: 'Non-verbals Accuracy',
    requires: 'Reference Script',
    five: 'Coughs, stutters, sighs, laughs, and vocal inflections match script cues naturally.',
    zero: 'Required non-verbals missing, unnatural, or unintended vocal glitches present.',
  },
  {
    id: '03',
    name: 'Prosody Accuracy',
    requires: 'Reference Script',
    five: 'Natural rhythm, stress, phrasing, and pitch contours aligned to punctuation and meaning.',
    zero: 'Unnatural cadence, wrong word emphasis, or broken phrasing.',
  },
  {
    id: '04',
    name: 'Pronunciation Accuracy',
    requires: 'Script &/or Target Words',
    five: 'General pronunciation (A) plus Target Word IPA (B) and Reference Audio (C) matches all score 5.0.',
    zero: 'Mispronounced words, slurred syllables, or Target Words failing both IPA and uploaded variation samples.',
  },
  {
    id: '05',
    name: 'Audio Generation Accuracy',
    requires: 'Reference Script',
    five: '100% word parity with the reference script (zero missing or added words).',
    zero: 'Major omissions, hallucinations, or truncated speech.',
  },
  {
    id: '06',
    name: 'Speaker Similarity Check',
    requires: 'Reference Audio',
    five: 'Exact voice identity match in timbre, pitch register, resonance, and vocal character.',
    zero: 'Completely different speaker with zero vocal similarity.',
  },
  {
    id: '07',
    name: 'Accent Check',
    requires: 'Standalone / Ref Audio',
    five: 'Consistent regional accent throughout the utterance; matches reference voice if supplied.',
    zero: 'Severe mid-utterance accent drift or wrong target accent.',
  },
  {
    id: '08',
    name: 'Background Noise',
    requires: 'Standalone (No Script)',
    five: 'Noise floor at or below -60 LUFS (studio silent background).',
    zero: 'Intrusive background noise at or above -20 LUFS.',
  },
  {
    id: '09',
    name: 'Speech Signal Quality',
    requires: 'Standalone (No Script)',
    five: 'Clear, intelligible speech around -16 LUFS with clean full-band spectrum.',
    zero: 'Severe distortion, clipping, spectral hollowing, or audio dropouts.',
  },
  {
    id: '10',
    name: 'Clicks & Pops Detector',
    requires: 'Standalone (No Script)',
    five: 'Zero digital clicks, splice pops, mouth clicks, or phase discontinuities.',
    zero: 'Frequent audible transient clicks, pops, or waveform glitches.',
  },
];

export const RubricReferenceView: React.FC = () => {
  return (
    <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          QC Scoring Rubric &amp; Acoustic Standards
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Reference specification for ElevenLabs V4 TTS auditory evaluation and ITU-R BS.1770-4 K-weighted loudness measurements.
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
              <th className="py-2.5 px-4 font-medium w-12">#</th>
              <th className="py-2.5 px-4 font-medium">Dimension</th>
              <th className="py-2.5 px-4 font-medium">Input Requirement</th>
              <th className="py-2.5 px-4 font-medium">Score 5.0 Anchor</th>
              <th className="py-2.5 px-4 font-medium">Score 0.0 Anchor</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {RUBRIC_ROWS.map((row) => (
              <tr key={row.id}>
                <td className="py-3 px-4 font-mono text-slate-400">{row.id}</td>
                <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  {row.name}
                </td>
                <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                  {row.requires}
                </td>
                <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{row.five}</td>
                <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{row.zero}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};
