import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { computeWordDiff } from './src/utils/wordDiff.ts';
import type {
  DspMetrics,
  MetricKey,
  MetricResult,
  PronunciationDetails,
  QcReport,
  TargetWordBreakdown,
  TargetWordInstanceResult,
} from './src/types/qc.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const EXTRACTION_MODEL_ID = 'gemini-3.5-flash-lite';
const DECISIONS_MODEL_ID = 'gemini-decision-2';
const INLINE_AUDIO_LIMIT_BYTES = 8 * 1024 * 1024;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const decisionsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

interface UploadedAudioRecord {
  id: string;
  name: string;
  mimeType: string;
  totalBytes: number;
  chunks: Buffer[];
  receivedBytes: number;
  completed: boolean;
  reusable: boolean;
  createdAt: number;
}

interface QcJobRecord {
  id: string;
  status: 'processing' | 'completed' | 'error';
  stage: string;
  report?: QcReport;
  error?: string;
  createdAt: number;
}

const uploadStore = new Map<string, UploadedAudioRecord>();
const jobStore = new Map<string, QcJobRecord>();

// Periodically clean up uploads and jobs older than 30 minutes
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, rec] of uploadStore.entries()) {
    if (rec.createdAt < cutoff) uploadStore.delete(id);
  }
  for (const [id, job] of jobStore.entries()) {
    if (job.createdAt < cutoff) jobStore.delete(id);
  }
}, 5 * 60 * 1000).unref();

interface TargetWordPayloadItem {
  word: string;
  ipa: string;
  variations: Array<{
    name: string;
    mimeType: string;
    buffer: Buffer;
  }>;
}

interface AnalyzePayload {
  targetAudioName: string;
  targetMimeType: string;
  targetBuffer: Buffer;
  referenceAudioName?: string;
  referenceMimeType?: string;
  referenceBuffer?: Buffer | null;
  referenceScript?: string;
  dspMetrics?: DspMetrics | null;
  targetWords?: TargetWordPayloadItem[];
}

const METRIC_LABELS: Record<MetricKey, string> = {
  emotionalAccuracy: 'Emotional Accuracy',
  nonVerbalsAccuracy: 'Non-verbals Accuracy',
  prosodyAccuracy: 'Prosody Accuracy',
  pronunciationAccuracy: 'Pronunciation Accuracy',
  audioGenerationAccuracy: 'Audio Generation Accuracy',
  speakerSimilarity: 'Speaker Similarity Check',
  accentCheck: 'Accent Check',
  backgroundNoise: 'Background Noise',
  speechSignalQuality: 'Speech Signal Quality',
  clicksAndPops: 'Clicks & Pops Detector',
};

function normalizeAudioMimeType(mime: string, fileName: string): string {
  const lower = (mime || '').toLowerCase().split(';')[0].trim();
  if (lower === 'audio/x-wav' || lower === 'audio/wave') return 'audio/wav';
  if (lower === 'audio/x-m4a' || lower === 'audio/m4a') return 'audio/mp4';
  if (lower === 'audio/mp3') return 'audio/mpeg';
  if (lower.startsWith('audio/')) return lower;
  const ext = fileName.split('.').pop()?.toLowerCase();
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'flac') return 'audio/flac';
  if (ext === 'ogg' || ext === 'oga') return 'audio/ogg';
  if (ext === 'm4a' || ext === 'aac') return 'audio/mp4';
  if (ext === 'webm') return 'audio/webm';
  return 'audio/wav';
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(0, Math.min(5, value)) * 10) / 10;
}

function scoreToStatus(score: number | null): 'pass' | 'warn' | 'fail' | 'skipped' {
  if (score === null) return 'skipped';
  if (score >= 4.0) return 'pass';
  if (score >= 2.5) return 'warn';
  return 'fail';
}

function countWordInScript(script: string, word: string): number {
  if (!script.trim() || !word.trim()) return 0;
  const escaped = word.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, 'gi');
  const matches = script.match(re);
  return matches ? matches.length : 0;
}

const metricObjectSchema = {
  type: 'object',
  properties: {
    score: { type: 'number', description: 'Calibrated score from 0.0 to 5.0' },
    summary: { type: 'string', description: 'Concise 1-2 sentence diagnostic summary' },
    findings: {
      type: 'array',
      items: { type: 'string' },
      description: 'Specific observations or issues found',
    },
    timestamps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          timeSec: { type: 'number' },
          label: { type: 'string' },
          severity: { type: 'string', enum: ['info', 'warn', 'critical'] },
        },
        required: ['timeSec', 'label', 'severity'],
      },
    },
  },
  required: ['score', 'summary', 'findings', 'timestamps'],
};

const targetWordBreakdownSchema = {
  type: 'object',
  properties: {
    word: { type: 'string' },
    audioOccurrences: { type: 'number' },
    notes: { type: 'string' },
    instances: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          instanceIndex: { type: 'number' },
          timeSec: { type: 'number' },
          spokenContext: { type: 'string' },
          ipaScore: { type: 'number' },
          ipaNotes: { type: 'string' },
          matchedVariationName: { type: 'string' },
          instanceReferenceScore: { type: 'number' },
          variationScores: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                variationName: { type: 'string' },
                score: { type: 'number' },
                notes: { type: 'string' },
              },
              required: ['variationName', 'score', 'notes'],
            },
          },
        },
        required: [
          'instanceIndex',
          'timeSec',
          'spokenContext',
          'ipaScore',
          'ipaNotes',
          'matchedVariationName',
          'instanceReferenceScore',
          'variationScores',
        ],
      },
    },
  },
  required: ['word', 'audioOccurrences', 'notes', 'instances'],
};

function buildResponseSchema(hasTargetWords: boolean) {
  const properties: Record<string, any> = {
    executiveSummary: { type: 'string' },
    transcribedText: {
      type: 'string',
      description: 'Exact verbatim word-for-word transcription of all spoken words in the target audio.',
    },
    accentAnalysis: {
      type: 'object',
      properties: {
        detectedAccent: { type: 'string' },
        consistency: { type: 'string', enum: ['Consistent', 'Minor Drift', 'Inconsistent'] },
        matchesReferenceAccent: { type: 'boolean' },
        notes: { type: 'string' },
      },
      required: ['detectedAccent', 'consistency', 'matchesReferenceAccent', 'notes'],
    },
    emotionalAccuracy: metricObjectSchema,
    nonVerbalsAccuracy: metricObjectSchema,
    prosodyAccuracy: metricObjectSchema,
    pronunciationAccuracy: metricObjectSchema,
    audioGenerationAccuracy: metricObjectSchema,
    speakerSimilarity: metricObjectSchema,
    accentCheck: metricObjectSchema,
    backgroundNoise: metricObjectSchema,
    speechSignalQuality: metricObjectSchema,
    clicksAndPops: metricObjectSchema,
  };

  const required = [
    'executiveSummary',
    'transcribedText',
    'accentAnalysis',
    'emotionalAccuracy',
    'nonVerbalsAccuracy',
    'prosodyAccuracy',
    'pronunciationAccuracy',
    'audioGenerationAccuracy',
    'speakerSimilarity',
    'accentCheck',
    'backgroundNoise',
    'speechSignalQuality',
    'clicksAndPops',
  ];

  if (hasTargetWords) {
    properties.targetWordBreakdowns = {
      type: 'array',
      items: targetWordBreakdownSchema,
    };
    required.push('targetWordBreakdowns');
  }

  return { type: 'object', properties, required };
}

async function callGeminiWithRetry(
  fn: () => Promise<any>,
  maxRetries = 2,
  attemptTimeoutMs = 75_000,
): Promise<any> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await Promise.race([
        fn(),
        new Promise((_, reject) =>
          setTimeout(
            () => reject(Object.assign(new Error('Upstream Gemini request timed out.'), { status: 504, code: 'ETIMEDOUT' })),
            attemptTimeoutMs,
          ),
        ),
      ]);
    } catch (err: any) {
      lastErr = err;
      const status = err?.status || err?.code;
      const isTransient =
        status === 504 ||
        status === 503 ||
        status === 500 ||
        status === 429 ||
        status === 'ECONNRESET' ||
        status === 'ETIMEDOUT';
      if (!isTransient || attempt === maxRetries) break;
      await new Promise((r) => setTimeout(r, 800 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return trimmed;
}

function buildSystemInstruction(hasTargetWords: boolean): string {
  const targetWordRules = hasTargetWords
    ? `
11. Target Words Pronunciation Reference Check (for each user-defined Target Word):
   - Scan the entire target audio sample (and the reference script if provided) to locate EVERY spoken occurrence of each Target Word (e.g., proper nouns, abbreviations, numbers).
   - For EACH spoken occurrence (instance #1, #2, ...) at its timestamp in seconds:
     a) IPA Comparison (0.0 to 5.0): If an IPA spelling is given for the Target Word, compare the phonemes actually pronounced in that instance against the IPA spelling. 5.0 = complete IPA match; 0.0 = no similarity at all.
     b) Reference Audio Variations Comparison (0.0 to 5.0): If Reference Audio Sample variation(s) are uploaded for that Target Word, compare THIS spoken instance against EACH uploaded variation clip individually and record a 0.0-5.0 similarity score in 'variationScores' for every variation!
        - Identify which variation matched best in 'matchedVariationName' (exact variation filename), OR set 'matchedVariationName' to "No Match" and 'instanceReferenceScore' to 0.0 if the spoken instance does NOT match any of the uploaded reference variations!
        - If it matches one of the acceptable variations, set 'instanceReferenceScore' to that similarity score (up to 5.0 for a 100% match).
   - Do NOT alter General Pronunciation Accuracy ('pronunciationAccuracy') based on Target Words; keep 'pronunciationAccuracy' as the general full-utterance pronunciation score (A).`
    : '';

  return `You are a senior speech synthesis and broadcast audio Quality Control engineer specializing in ElevenLabs V4 TTS evaluation.
Listen carefully to the uploaded target audio sample (labeled [TARGET AUDIO SAMPLE TO AUDIT]) and any labeled reference audio clips, and return strictly calibrated scores from 0.0 to 5.0 (in 0.1 increments) for each requested metric.

Scoring Rubrics (0.0 to 5.0):
1. Emotional Accuracy (when Reference Script is supplied):
   - 5.0: Delivery precisely conveys the emotional intent, tone, urgency, warmth, or mood implied by the script and any emotional cues.
   - 2.5: Flat, neutral, or partially mismatched emotion.
   - 0.0: Completely wrong emotion (e.g., cheerful delivery on tragic/angry text).
2. Non-verbals Accuracy (when Reference Script is supplied):
   - Check if non-verbal vocalizations (e.g. [cough], [sigh], [laugh], [stutter], [gasp], breathiness, vocal inflections, pauses) written or implied in the script are naturally and accurately performed.
   - If the script contains NO explicit non-verbal tags, evaluate naturalness of micro-breaths, vocal inflections, and absence of unintended weird non-verbal artifacts (score 4.5-5.0 if clean and natural).
3. Prosody Accuracy (when Reference Script is supplied):
   - Evaluate rhythm, phrasing, emphasis/stress on key words, intonation contours (questions rising, statements falling), and punctuation pauses.
4. Pronunciation Accuracy (General Pronunciation Accuracy - when Reference Script is supplied):
   - Evaluate general phonetic accuracy, clarity, and absence of slurred or garbled syllables across the whole utterance. Flag any mispronounced words in findings.
5. Audio Generation Accuracy (when Reference Script is supplied):
   - Listen and produce an exact verbatim 'transcribedText' of every spoken word in the target audio sample (do NOT include bracketed stage tags unless actually spoken as words).
   - Score 5.0 if every spoken word matches the script; deduct proportionally for skipped/missing words, extra/hallucinated words, or truncated endings.
6. Speaker Similarity Check (when Episode Speaker Reference Audio is supplied):
   - Compare the speaker voice in the target audio sample directly against the Episode Speaker Reference Audio.
   - 5.0 = Exact match (same speaker identity, vocal timbre, pitch register, formant structure, resonance).
   - 2.5 = Somewhat similar gender/pitch range, noticeably different voice identity.
   - 0.0 = Completely different speaker (zero similarity).
7. Accent Check (always run):
   - Identify the speaker's accent in the target audio sample (e.g., General American, British RP, Indian English, Australian, etc.), check whether the accent stays consistent without unnatural mid-sentence accent drift, and if Episode Speaker Reference Audio is provided, check whether it matches that speaker's accent.
8. Background Noise (always run, no script required):
   - Use BOTH your auditory perception (hiss, room tone, hum, static, ambience) AND the provided measured K-weighted Noise Floor LUFS.
   - Calibration anchor: Score 5.0 if background noise is <= -60 LUFS (studio silent floor). Score 0.0 if background noise is >= -20 LUFS (heavy intrusive noise). Map linearly between -60 LUFS (5.0) and -20 LUFS (0.0), adjusting down if audible hum/artifacting exists despite low RMS.
9. Speech Signal Quality (always run, no script required):
   - Evaluate speech intelligibility, loudness comfort (~ -16 LUFS target), spectral completeness, and absence of robotic vocoder buzz, metallic phasing, dropouts/discontinuations, or clipping distortion.
   - 5.0 = Crystal clear, full-spectrum speech near -16 LUFS, zero dropouts/distortion.
   - 0.0 = Severe spectral problems, dropouts/discontinuations, heavy clipping or unintelligible distortion.
10. Clicks & Pops Detector (always run, no script required):
   - Carefully inspect the target audio sample for digital clicks, splice pops, mouth clicks, electrical crackles, and waveform discontinuities.
   - Review the provided DSP transient candidate timestamps: verify whether each candidate is an actual click/pop/glitch vs a normal natural speech plosive (/p/, /t/, /k/), and note any subtle clicks you hear.
   - 5.0 = Completely clean, zero clicks or pops.
   - 0.0 = Frequent or severe audible clicks, pops, or splice glitches.${targetWordRules}

Keep findings concrete, specific, and grounded in what is actually heard in the audio. Include timestamps in seconds whenever you notice a localized defect, and ensure every timeSec is strictly within the audio duration.`;
}

function buildUserPrompt(payload: AnalyzePayload): string {
  const hasScript = Boolean(payload.referenceScript && payload.referenceScript.trim().length > 0);
  const hasRefAudio = Boolean(payload.referenceBuffer && payload.referenceBuffer.length > 0);
  const targetWords = payload.targetWords || [];

  const lines: string[] = [
    `Target Audio File to Audit: "${payload.targetAudioName}" (attached below under [TARGET AUDIO SAMPLE TO AUDIT])`,
    hasRefAudio
      ? `Episode Speaker Reference Audio: "${payload.referenceAudioName}" (attached below under [EPISODE SPEAKER SIMILARITY REFERENCE AUDIO])`
      : 'Episode Speaker Reference Audio: NOT PROVIDED (score speakerSimilarity as 0 with summary stating reference audio was not provided).',
    '',
    hasScript
      ? `Reference Script:\n"""\n${payload.referenceScript?.trim()}\n"""`
      : 'Reference Script: NOT PROVIDED (evaluate standalone audio quality, accent, transcription, noise, signal quality, clicks/pops, and any Target Words detected in the audio; for script-dependent metrics 1-5, note that no reference script was provided).',
  ];

  if (targetWords.length > 0) {
    lines.push('', 'Pronunciation Reference — Target Words to Verify:');
    targetWords.forEach((tw, idx) => {
      const scriptCount = hasScript ? countWordInScript(payload.referenceScript || '', tw.word) : null;
      const varNames = tw.variations.map((v) => `"${v.name}"`).join(', ');
      lines.push(
        `${idx + 1}. Target Word: "${tw.word}" | IPA: ${tw.ipa ? `"${tw.ipa}"` : '(none)'}${
          scriptCount !== null ? ` | Script occurrences: ${scriptCount}` : ''
        } | Reference Audio Variations (${tw.variations.length}): ${
          tw.variations.length > 0 ? varNames : 'None uploaded'
        }`,
      );
    });
  }

  if (payload.dspMetrics) {
    const d = payload.dspMetrics;
    lines.push(
      '',
      'Measured Acoustic DSP Telemetry (ITU-R BS.1770-4 K-weighted):',
      `- Duration: ${d.durationSec}s (every reported timeSec must be between 0 and ${d.durationSec}) | Sample Rate: ${d.sampleRate} Hz | Channels: ${d.channels}`,
      `- Integrated Loudness: ${d.integratedLufs} LUFS (target: -16.0 LUFS)`,
      `- Estimated Noise Floor: ${d.noiseFloorLufs} LUFS (method: ${d.noiseFloorMethod}; rubric: 5.0 <= -60 LUFS, 0.0 >= -20 LUFS)`,
      `- True Peak: ${d.truePeakDb} dBTP | Clipped Samples: ${d.clippedSamples}`,
      `- Dynamic Range: ${d.dynamicRangeLu} LU | Estimated Bandwidth Cutoff: ${d.highFreqCutoffHz} Hz`,
      d.transientCandidates.length > 0
        ? `- DSP Transient Click/Pop Candidates: ${d.transientCandidates
            .map((t) => `${t.timeSec.toFixed(2)}s (+${t.strengthDb}dB ${t.kind})`)
            .join(', ')}`
        : '- DSP Transient Click/Pop Candidates: None detected above threshold',
    );
  }

  return lines.join('\n');
}

const SIX_LEVEL_QUALITY_RUBRIC = (label0: string, label5: string): string[] => [
  `0 - ${label0}`,
  '1 - Very poor; severe defects throughout.',
  '2 - Below standard; clear noticeable flaws.',
  '3 - Acceptable; minor or occasional flaws.',
  '4 - Good; clean with only negligible blemishes.',
  `5 - ${label5}`,
];

function buildDecisionQuestions(params: {
  hasScript: boolean;
  hasRefAudio: boolean;
  payload: AnalyzePayload;
  transcribedText: string;
  wordAccuracyPct: number | null;
  missingWords: string[];
  addedWords: string[];
  targetWords: TargetWordPayloadItem[];
  parsedBreakdowns: any[];
}): Record<string, any> {
  const {
    hasScript,
    hasRefAudio,
    payload,
    transcribedText,
    wordAccuracyPct,
    missingWords,
    addedWords,
    targetWords,
    parsedBreakdowns,
  } = params;

  const dsp = payload.dspMetrics;
  const questions: Record<string, any> = {
    accentCheck: {
      type: 'score',
      instructions:
        'Evaluate the speaker accent naturalness and consistency throughout [TARGET AUDIO SAMPLE TO AUDIT]' +
        (hasRefAudio ? ' and alignment with [EPISODE SPEAKER SIMILARITY REFERENCE AUDIO].' : '.'),
      criteria: SIX_LEVEL_QUALITY_RUBRIC(
        'Severe unnatural accent breaks or completely mismatched accent.',
        'Completely consistent, natural accent throughout.',
      ),
    },
    accent_consistency: {
      type: 'choice',
      instructions: 'Classify the accent consistency across [TARGET AUDIO SAMPLE TO AUDIT].',
      criteria: {
        consistent: 'Accent stays steady and natural from start to finish.',
        minor_drift: 'Slight occasional shift on a few words.',
        inconsistent: 'Noticeable mid-sentence or frequent accent switching.',
      },
    },
    backgroundNoise: {
      type: 'score',
      instructions:
        'Evaluate background noise, room tone, hiss, hum, and static in [TARGET AUDIO SAMPLE TO AUDIT].' +
        (dsp
          ? ` Measured K-weighted noise floor is ${dsp.noiseFloorLufs} LUFS (rubric: 5 = <= -60 LUFS studio silence, 0 = >= -20 LUFS heavy noise).`
          : ' Rubric: 5 = studio silent <= -60 LUFS, 0 = heavy intrusive noise >= -20 LUFS.'),
      criteria: SIX_LEVEL_QUALITY_RUBRIC(
        'Heavy intrusive background noise, hiss, or hum (>= -20 LUFS).',
        'Studio silent background noise floor (<= -60 LUFS) with zero audible hiss or hum.',
      ),
    },
    speechSignalQuality: {
      type: 'score',
      instructions:
        'Evaluate speech signal intelligibility, spectral fullness, loudness comfort (~ -16 LUFS target), and absence of vocoder buzz, metallic phasing, dropouts, or clipping distortion in [TARGET AUDIO SAMPLE TO AUDIT].' +
        (dsp
          ? ` Measured integrated loudness: ${dsp.integratedLufs} LUFS, true peak: ${dsp.truePeakDb} dBTP, clipped samples: ${dsp.clippedSamples}, bandwidth cutoff: ${dsp.highFreqCutoffHz} Hz.`
          : ''),
      criteria: SIX_LEVEL_QUALITY_RUBRIC(
        'Severe spectral problems, dropouts, heavy clipping, or unintelligible distortion.',
        'Crystal clear, full-spectrum speech near -16 LUFS with zero dropouts or distortion.',
      ),
    },
    clicksAndPops: {
      type: 'score',
      instructions:
        'Evaluate [TARGET AUDIO SAMPLE TO AUDIT] for audible digital clicks, splice pops, mouth clicks, crackles, and waveform discontinuities (distinguishing true clicks/pops from normal speech plosives).' +
        (dsp && dsp.transientCandidates.length > 0
          ? ` DSP flagged transient candidates at: ${dsp.transientCandidates.map((t) => `${t.timeSec.toFixed(2)}s`).join(', ')}.`
          : ' No strong DSP transient candidates detected.'),
      criteria: SIX_LEVEL_QUALITY_RUBRIC(
        'Frequent or severe audible clicks, pops, crackles, or splice glitches.',
        'Completely clean signal with zero audible clicks or pops.',
      ),
    },
  };

  if (hasScript) {
    questions.emotionalAccuracy = {
      type: 'score',
      instructions:
        'Compare [TARGET AUDIO SAMPLE TO AUDIT] against the Reference Script and any emotional cues (e.g. [whispering], [excited], [angry], [sarcastic]). Rate how accurately the voice conveys the scripted emotions.',
      criteria: SIX_LEVEL_QUALITY_RUBRIC(
        'Completely wrong emotion compared to the script.',
        'Delivery precisely conveys every emotional intent, tone, and cue in the script.',
      ),
    };
    questions.nonVerbalsAccuracy = {
      type: 'score',
      instructions:
        'Evaluate non-verbal vocalizations (breaths, sighs, laughs, coughs, stuttering, vocal inflections) in [TARGET AUDIO SAMPLE TO AUDIT] relative to the Reference Script.',
      criteria: SIX_LEVEL_QUALITY_RUBRIC(
        'Missing required non-verbals or distracting unnatural vocal glitches.',
        'Natural, well-timed non-verbals and inflections with zero unintended artifacts.',
      ),
    };
    questions.prosodyAccuracy = {
      type: 'score',
      instructions:
        'Evaluate rhythm, phrasing, word emphasis, intonation contours (questions rising, statements falling), and punctuation pauses in [TARGET AUDIO SAMPLE TO AUDIT] against the Reference Script.',
      criteria: SIX_LEVEL_QUALITY_RUBRIC(
        'Robotic, monotonous, or broken phrasing that contradicts punctuation.',
        'Expressive, natural prosody with accurate pacing, stress, and intonation.',
      ),
    };
    questions.pronunciationAccuracy = {
      type: 'score',
      instructions:
        'Rate general phonetic pronunciation accuracy, clarity, and absence of slurred or garbled syllables across the whole [TARGET AUDIO SAMPLE TO AUDIT] against the Reference Script.',
      criteria: SIX_LEVEL_QUALITY_RUBRIC(
        'Frequent mispronunciations or unintelligible garbled words.',
        'Crisp, accurate pronunciation across the entire utterance.',
      ),
    };
    questions.audioGenerationAccuracy = {
      type: 'score',
      instructions:
        `Evaluate spoken word fidelity between [TARGET AUDIO SAMPLE TO AUDIT] and the Reference Script. Verbatim transcript word accuracy is ${
          wordAccuracyPct !== null ? `${wordAccuracyPct}%` : 'unknown'
        }. Missing words (${missingWords.length}): ${missingWords.slice(0, 12).join(', ') || 'none'}. Added words (${addedWords.length}): ${addedWords.slice(0, 12).join(', ') || 'none'}. Transcript excerpt: "${transcribedText.slice(0, 400)}"`,
      criteria: SIX_LEVEL_QUALITY_RUBRIC(
        'Major omissions, hallucinations, or wrong text read.',
        'All scripted words spoken accurately with zero unintended additions or omissions.',
      ),
    };
  }

  if (hasRefAudio) {
    questions.speakerSimilarity = {
      type: 'score',
      instructions:
        'Compare the speaker voice identity in [TARGET AUDIO SAMPLE TO AUDIT] directly against [EPISODE SPEAKER SIMILARITY REFERENCE AUDIO] (vocal timbre, pitch register, formant structure, resonance).',
      criteria: SIX_LEVEL_QUALITY_RUBRIC(
        'Completely different speaker with zero similarity.',
        'Exact same speaker voice identity, timbre, and vocal characteristics.',
      ),
    };
    questions.matches_ref_accent = {
      type: 'noul',
      instructions:
        'Does the speaker in [TARGET AUDIO SAMPLE TO AUDIT] have the same regional accent as [EPISODE SPEAKER SIMILARITY REFERENCE AUDIO]?',
    };
  }

  // Target Word per-instance IPA and Reference Audio variation questions
  targetWords.forEach((tw, wIdx) => {
    const matchedRaw =
      parsedBreakdowns.find(
        (b) => String(b?.word || '').trim().toLowerCase() === tw.word.trim().toLowerCase(),
      ) || {};
    const rawInstances: any[] = Array.isArray(matchedRaw.instances) ? matchedRaw.instances : [];
    const hasIpa = tw.ipa.trim().length > 0;
    const hasVars = tw.variations.length > 0;

    rawInstances.forEach((inst, instIdx) => {
      const timeSec = Math.max(0, Number(inst?.timeSec ?? 0));
      const context = String(inst?.spokenContext || tw.word);

      if (hasIpa) {
        questions[`tw_${wIdx}_inst_${instIdx}_ipa`] = {
          type: 'score',
          instructions: `Listen to the spoken instance of Target Word "${tw.word}" in [TARGET AUDIO SAMPLE TO AUDIT] around ${timeSec.toFixed(1)}s ("${context}"). Rate how closely its phonemes match the IPA "${tw.ipa.trim()}".`,
          criteria: SIX_LEVEL_QUALITY_RUBRIC(
            'No similarity to the target IPA pronunciation.',
            'Exact 100% phoneme match to the user-defined IPA spelling.',
          ),
        };
      }

      if (hasVars) {
        tw.variations.forEach((v, vIdx) => {
          questions[`tw_${wIdx}_inst_${instIdx}_var_${vIdx}`] = {
            type: 'score',
            instructions: `Compare the spoken instance of Target Word "${tw.word}" in [TARGET AUDIO SAMPLE TO AUDIT] around ${timeSec.toFixed(1)}s ("${context}") directly against [TARGET WORD "${tw.word}" REFERENCE VARIATION #${vIdx + 1}: "${v.name}"].`,
            criteria: SIX_LEVEL_QUALITY_RUBRIC(
              'No pronunciation similarity to this reference audio variation.',
              '100% pronunciation match to this reference audio variation.',
            ),
          };
        });

        questions[`tw_${wIdx}_inst_${instIdx}_match`] = {
          type: 'noul',
          instructions: `Does the spoken instance of "${tw.word}" around ${timeSec.toFixed(1)}s ("${context}") in [TARGET AUDIO SAMPLE TO AUDIT] acceptably match at least one of its uploaded Reference Audio Variations?`,
        };
      }
    });
  });

  return questions;
}

async function attachAudioPart(
  buffer: Buffer,
  mimeType: string,
  displayName: string,
  useFilesApi: boolean,
  uploadedGeminiFiles: string[],
): Promise<{ type: 'audio'; mime_type: string; data?: string; uri?: string }> {
  if (useFilesApi) {
    const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
    const uploaded = await ai.files.upload({
      file: blob,
      config: { mimeType, displayName },
    });
    if (uploaded.name) uploadedGeminiFiles.push(uploaded.name);
    return {
      type: 'audio',
      mime_type: uploaded.mimeType || mimeType,
      uri: uploaded.uri,
    };
  }
  return {
    type: 'audio',
    mime_type: mimeType,
    data: buffer.toString('base64'),
  };
}

async function runQcAnalysis(payload: AnalyzePayload, onStage?: (stage: string) => void): Promise<QcReport> {
  if (!process.env.GEMINI_API_KEY) {
    throw Object.assign(
      new Error('GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.'),
      { status: 500 },
    );
  }

  const hasScript = Boolean(payload.referenceScript && payload.referenceScript.trim().length > 0);
  const hasRefAudio = Boolean(payload.referenceBuffer && payload.referenceBuffer.length > 0);
  const targetWords = (payload.targetWords || []).filter((tw) => tw.word.trim().length > 0);
  const hasTargetWords = targetWords.length > 0;

  const targetMime = normalizeAudioMimeType(payload.targetMimeType, payload.targetAudioName);
  const refMime = payload.referenceAudioName
    ? normalizeAudioMimeType(payload.referenceMimeType || '', payload.referenceAudioName)
    : 'audio/wav';

  let totalAudioBytes =
    payload.targetBuffer.length + (payload.referenceBuffer ? payload.referenceBuffer.length : 0);
  for (const tw of targetWords) {
    for (const v of tw.variations) {
      totalAudioBytes += v.buffer.length;
    }
  }

  const useFilesApi = totalAudioBytes > INLINE_AUDIO_LIMIT_BYTES;
  const uploadedGeminiFiles: string[] = [];

  try {
    if (useFilesApi) {
      onStage?.('Uploading audio streams to Gemini Files API...');
    }

    const inputParts: Array<
      | { type: 'text'; text: string }
      | { type: 'audio'; mime_type: string; data?: string; uri?: string }
    > = [
      { type: 'text', text: `${buildUserPrompt(payload)}\n` },
      { type: 'text', text: `[TARGET AUDIO SAMPLE TO AUDIT: "${payload.targetAudioName}"]\n` },
      await attachAudioPart(
        payload.targetBuffer,
        targetMime,
        payload.targetAudioName,
        useFilesApi,
        uploadedGeminiFiles,
      ),
    ];

    if (hasRefAudio && payload.referenceBuffer) {
      inputParts.push({
        type: 'text',
        text: `\n[EPISODE SPEAKER SIMILARITY REFERENCE AUDIO: "${payload.referenceAudioName || 'speaker-ref'}"]\n`,
      });
      inputParts.push(
        await attachAudioPart(
          payload.referenceBuffer,
          refMime,
          payload.referenceAudioName || 'reference-audio',
          useFilesApi,
          uploadedGeminiFiles,
        ),
      );
    }

    // Attach Target Word variation reference audio clips clearly labeled
    for (const tw of targetWords) {
      for (let vIdx = 0; vIdx < tw.variations.length; vIdx++) {
        const v = tw.variations[vIdx];
        const vMime = normalizeAudioMimeType(v.mimeType, v.name);
        inputParts.push({
          type: 'text',
          text: `\n[TARGET WORD "${tw.word}" REFERENCE VARIATION #${vIdx + 1}: "${v.name}"]\n`,
        });
        inputParts.push(
          await attachAudioPart(v.buffer, vMime, v.name, useFilesApi, uploadedGeminiFiles),
        );
      }
    }

    onStage?.(
      hasTargetWords
        ? `Transcribing audio & locating ${targetWords.length} Target Word(s)...`
        : 'Transcribing audio & extracting acoustic findings...',
    );

    const interaction = await callGeminiWithRetry(() =>
      ai.interactions.create({
        model: EXTRACTION_MODEL_ID,
        system_instruction: buildSystemInstruction(hasTargetWords),
        input: inputParts as any,
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: buildResponseSchema(hasTargetWords),
        },
      }),
    );

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      throw Object.assign(new Error('Empty analysis response returned from Gemini.'), { status: 502 });
    }

    const parsed = JSON.parse(stripJsonFences(rawText));

    const transcribedText = String(parsed.transcribedText || '').trim();
    const diff = hasScript
      ? computeWordDiff(payload.referenceScript || '', transcribedText)
      : { diffTokens: [], missingWords: [], addedWords: [], wordAccuracyPct: null };

    const rawBreakdowns: any[] = Array.isArray(parsed.targetWordBreakdowns)
      ? parsed.targetWordBreakdowns
      : [];

    onStage?.('Running calibrated rubric scoring with gemini-decision-2...');

    const decisionQuestions = buildDecisionQuestions({
      hasScript,
      hasRefAudio,
      payload,
      transcribedText,
      wordAccuracyPct: diff.wordAccuracyPct,
      missingWords: diff.missingWords,
      addedWords: diff.addedWords,
      targetWords,
      parsedBreakdowns: rawBreakdowns,
    });

    const decisionResponse = await callGeminiWithRetry(() =>
      decisionsAi.decisions.create({
        model: DECISIONS_MODEL_ID,
        input: inputParts as any,
        questions: decisionQuestions,
      }),
    );

    const answers = decisionResponse?.answers;
    if (!answers) {
      const blockReason = (decisionResponse as any)?.prompt_feedback?.block_reason;
      throw Object.assign(
        new Error(
          blockReason
            ? `Decisions API blocked input (${blockReason}).`
            : 'Decisions API returned no rubric answers.',
        ),
        { status: 502 },
      );
    }

    const readDecisionScore = (key: string): number | null => {
      const ans = answers[key];
      if (ans?.type === 'score' && typeof ans.score === 'number') {
        return clampScore(ans.score);
      }
      return null;
    };

    const maxDurationSec = payload.dspMetrics?.durationSec;
    const clampTimeSec = (t: number) => {
      const nonNeg = Math.max(0, Number.isFinite(t) ? t : 0);
      return maxDurationSec && maxDurationSec > 0 ? Math.min(maxDurationSec, nonNeg) : nonNeg;
    };

    const scriptOnlyKeys = new Set<MetricKey>([
      'emotionalAccuracy',
      'nonVerbalsAccuracy',
      'prosodyAccuracy',
      'pronunciationAccuracy',
      'audioGenerationAccuracy',
    ]);

    const metricKeys: MetricKey[] = [
      'emotionalAccuracy',
      'nonVerbalsAccuracy',
      'prosodyAccuracy',
      'pronunciationAccuracy',
      'audioGenerationAccuracy',
      'speakerSimilarity',
      'accentCheck',
      'backgroundNoise',
      'speechSignalQuality',
      'clicksAndPops',
    ];

    const metrics = {} as Record<MetricKey, MetricResult>;

    for (const key of metricKeys) {
      const rawMetric = parsed[key] || {
        score: 0,
        summary: 'No analysis returned.',
        findings: [],
        timestamps: [],
      };

      if (scriptOnlyKeys.has(key) && !hasScript) {
        metrics[key] = {
          key,
          label: METRIC_LABELS[key],
          score: null,
          status: 'skipped',
          summary: 'Skipped — supply an optional reference script to evaluate this dimension.',
          findings: [],
          timestamps: [],
        };
        continue;
      }

      if (key === 'speakerSimilarity' && !hasRefAudio) {
        metrics[key] = {
          key,
          label: METRIC_LABELS[key],
          score: null,
          status: 'skipped',
          summary: 'Skipped — upload a reference speaker audio file to run Speaker Similarity Check.',
          findings: [],
          timestamps: [],
        };
        continue;
      }

      const decisionScore = readDecisionScore(key);
      if (decisionScore === null) {
        throw Object.assign(
          new Error(`Decisions API did not return a score for metric "${key}".`),
          { status: 502 },
        );
      }

      const findings: string[] = Array.isArray(rawMetric.findings)
        ? rawMetric.findings.map((f: unknown) => String(f))
        : [];

      if (key === 'audioGenerationAccuracy' && hasScript) {
        if (diff.missingWords.length > 0) {
          findings.unshift(`Missing from audio (${diff.missingWords.length}): ${diff.missingWords.join(', ')}`);
        }
        if (diff.addedWords.length > 0) {
          findings.unshift(`Added in audio (${diff.addedWords.length}): ${diff.addedWords.join(', ')}`);
        }
      }

      metrics[key] = {
        key,
        label: METRIC_LABELS[key],
        score: decisionScore,
        status: scoreToStatus(decisionScore),
        summary: String(rawMetric.summary || ''),
        findings,
        timestamps: Array.isArray(rawMetric.timestamps)
          ? rawMetric.timestamps.map((t: any) => ({
              timeSec: clampTimeSec(Number(t.timeSec ?? 0)),
              label: String(t.label ?? ''),
              severity: t.severity === 'critical' || t.severity === 'warn' ? t.severity : 'info',
            }))
          : [],
      };
    }

    // Build Pronunciation Details (A, B, C, D) and Target Word Breakdowns scored by gemini-decision-2
    const generalScore = metrics.pronunciationAccuracy.score; // A: unchanged General Pronunciation Accuracy

    const targetWordBreakdowns: TargetWordBreakdown[] = [];
    const ipaWordScores: number[] = [];
    const refWordScores: number[] = [];

    targetWords.forEach((tw, wIdx) => {
      const matchedRaw =
        rawBreakdowns.find(
          (b) => String(b?.word || '').trim().toLowerCase() === tw.word.trim().toLowerCase(),
        ) || {};

      const scriptOccurrences = hasScript ? countWordInScript(payload.referenceScript || '', tw.word) : 0;
      const uploadedVariationNames = tw.variations.map((v) => v.name);
      const hasIpa = tw.ipa.trim().length > 0;
      const hasVars = uploadedVariationNames.length > 0;

      const rawInstances: any[] = Array.isArray(matchedRaw.instances) ? matchedRaw.instances : [];
      const instances: TargetWordInstanceResult[] = rawInstances.map((inst, instIdx) => {
        const rawVarScores: any[] = Array.isArray(inst?.variationScores) ? inst.variationScores : [];
        const variationScores = tw.variations.map((v, vIdx) => {
          const foundNote = rawVarScores.find(
            (vs) => String(vs?.variationName || '').trim().toLowerCase() === v.name.toLowerCase(),
          );
          const decVarScore = readDecisionScore(`tw_${wIdx}_inst_${instIdx}_var_${vIdx}`);
          return {
            variationName: v.name,
            score: decVarScore ?? 0,
            notes: foundNote ? String(foundNote.notes || '') : '',
          };
        });

        const matchAns = answers[`tw_${wIdx}_inst_${instIdx}_match`];
        const hasMatchProb = matchAns?.type === 'noul' ? matchAns.noul : 0;
        const bestVar = variationScores.reduce<{ variationName: string; score: number } | null>(
          (best, cur) => (!best || cur.score > best.score ? cur : best),
          null,
        );

        const isNoMatch =
          !hasVars ||
          !bestVar ||
          hasMatchProb < 0.45 ||
          bestVar.score < 2.0;

        const instanceReferenceScore: number | null = hasVars
          ? isNoMatch
            ? 0
            : bestVar!.score
          : null;

        const decIpaScore = hasIpa ? readDecisionScore(`tw_${wIdx}_inst_${instIdx}_ipa`) : null;

        return {
          instanceIndex: Number(inst?.instanceIndex ?? instIdx + 1),
          timeSec: clampTimeSec(Number(inst?.timeSec ?? 0)),
          spokenContext: String(inst?.spokenContext || tw.word),
          ipaScore: hasIpa ? (decIpaScore ?? 0) : null,
          ipaNotes: String(inst?.ipaNotes || ''),
          matchedVariationName: hasVars ? (isNoMatch ? 'No Match' : bestVar!.variationName) : null,
          instanceReferenceScore,
          variationScores,
        };
      });

      const audioOccurrences = Math.max(
        instances.length,
        Number(matchedRaw.audioOccurrences ?? instances.length),
      );

      let wordIpaScore: number | null = null;
      if (hasIpa) {
        if (instances.length > 0) {
          const vals = instances
            .map((i) => i.ipaScore)
            .filter((v): v is number => v !== null);
          wordIpaScore = vals.length > 0 ? clampScore(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
        } else if (scriptOccurrences > 0) {
          wordIpaScore = 0; // Expected from script but omitted in audio
        }
      }

      let wordReferenceScore: number | null = null;
      if (hasVars) {
        if (instances.length > 0) {
          const vals = instances
            .map((i) => i.instanceReferenceScore)
            .filter((v): v is number => v !== null);
          wordReferenceScore =
            vals.length > 0 ? clampScore(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
        } else if (scriptOccurrences > 0) {
          wordReferenceScore = 0; // Expected from script but omitted in audio
        }
      }

      if (wordIpaScore !== null) ipaWordScores.push(wordIpaScore);
      if (wordReferenceScore !== null) refWordScores.push(wordReferenceScore);

      const wordMeanScore =
        wordIpaScore !== null && wordReferenceScore !== null
          ? clampScore((wordIpaScore + wordReferenceScore) / 2)
          : wordIpaScore ?? wordReferenceScore;

      targetWordBreakdowns.push({
        word: tw.word.trim(),
        ipa: tw.ipa.trim(),
        scriptOccurrences,
        audioOccurrences,
        uploadedVariationNames,
        wordIpaScore,
        wordReferenceScore,
        wordMeanScore,
        instances,
        notes: String(
          matchedRaw.notes ||
            (instances.length === 0
              ? 'Target word was not detected in the audio sample.'
              : `Detected ${instances.length} instance(s) in audio.`),
        ),
      });
    });

    const targetWordsIpaScore =
      ipaWordScores.length > 0
        ? clampScore(ipaWordScores.reduce((a, b) => a + b, 0) / ipaWordScores.length)
        : null;

    const targetWordsReferenceScore =
      refWordScores.length > 0
        ? clampScore(refWordScores.reduce((a, b) => a + b, 0) / refWordScores.length)
        : null;

    const targetWordsAccuracyMean =
      targetWordsIpaScore !== null && targetWordsReferenceScore !== null
        ? clampScore((targetWordsIpaScore + targetWordsReferenceScore) / 2)
        : targetWordsIpaScore ?? targetWordsReferenceScore;

    const combinedPronunciationScore =
      generalScore !== null && targetWordsAccuracyMean !== null
        ? clampScore((generalScore + targetWordsAccuracyMean) / 2)
        : targetWordsAccuracyMean ?? generalScore;

    // Combine General Pronunciation (A) and Target Words Mean (D) into the active Pronunciation Accuracy metric
    if (hasTargetWords && combinedPronunciationScore !== null) {
      const existingSummary =
        generalScore !== null
          ? metrics.pronunciationAccuracy.summary
          : 'Evaluated Target Words pronunciation against IPA and reference audio samples (no full reference script supplied).';

      metrics.pronunciationAccuracy = {
        ...metrics.pronunciationAccuracy,
        score: combinedPronunciationScore,
        status: scoreToStatus(combinedPronunciationScore),
        summary: existingSummary,
        findings: [
          ...metrics.pronunciationAccuracy.findings,
          ...targetWordBreakdowns.map(
            (b) =>
              `Target "${b.word}" (${b.audioOccurrences} spoken): IPA ${
                b.wordIpaScore !== null ? b.wordIpaScore.toFixed(1) : 'N/A'
              } · Ref ${b.wordReferenceScore !== null ? b.wordReferenceScore.toFixed(1) : 'N/A'}`,
          ),
        ],
        timestamps: [
          ...metrics.pronunciationAccuracy.timestamps,
          ...targetWordBreakdowns.flatMap((b) =>
            b.instances.map((inst) => ({
              timeSec: inst.timeSec,
              label: `"${b.word}" #${inst.instanceIndex} (${inst.matchedVariationName || 'IPA'})`,
              severity:
                (inst.instanceReferenceScore ?? inst.ipaScore ?? 5) < 2.5
                  ? ('critical' as const)
                  : (inst.instanceReferenceScore ?? inst.ipaScore ?? 5) < 4.0
                    ? ('warn' as const)
                    : ('info' as const),
            })),
          ),
        ],
      };
    }

    const pronunciationDetails: PronunciationDetails = {
      generalScore,
      targetWordsIpaScore,
      targetWordsReferenceScore,
      targetWordsAccuracyMean,
      combinedPronunciationScore,
      targetWordBreakdowns,
    };

    const activeScores = Object.values(metrics)
      .map((m) => m.score)
      .filter((s): s is number => s !== null);

    const overallScore =
      activeScores.length > 0
        ? Math.round((activeScores.reduce((a, b) => a + b, 0) / activeScores.length) * 10) / 10
        : 0;

    const verdict: QcReport['verdict'] =
      overallScore >= 4.0 ? 'Approved' : overallScore >= 2.8 ? 'Needs Review' : 'Rejected';

    const consistencyAns = answers.accent_consistency;
    const consistencyValue: 'Consistent' | 'Minor Drift' | 'Inconsistent' =
      consistencyAns?.type === 'choice'
        ? consistencyAns.choice === 'minor_drift'
          ? 'Minor Drift'
          : consistencyAns.choice === 'inconsistent'
            ? 'Inconsistent'
            : 'Consistent'
        : parsed.accentAnalysis?.consistency === 'Minor Drift' ||
            parsed.accentAnalysis?.consistency === 'Inconsistent'
          ? parsed.accentAnalysis.consistency
          : 'Consistent';

    const matchRefAns = answers.matches_ref_accent;
    const matchesReferenceAccent = hasRefAudio
      ? matchRefAns?.type === 'noul'
        ? matchRefAns.noul >= 0.5
        : Boolean(parsed.accentAnalysis?.matchesReferenceAccent)
      : null;

    return {
      overallScore,
      verdict,
      executiveSummary: String(parsed.executiveSummary || ''),
      metrics,
      pronunciationDetails,
      scriptComparison: {
        hasReferenceScript: hasScript,
        transcribedText,
        missingWords: diff.missingWords,
        addedWords: diff.addedWords,
        wordAccuracyPct: diff.wordAccuracyPct,
        diffTokens: diff.diffTokens,
      },
      accentAnalysis: {
        detectedAccent: String(parsed.accentAnalysis?.detectedAccent || 'Undetermined'),
        consistency: consistencyValue,
        matchesReferenceAccent,
        notes: String(parsed.accentAnalysis?.notes || ''),
      },
      analyzedAt: new Date().toISOString(),
      modelUsed: DECISIONS_MODEL_ID,
    };
  } finally {
    for (const fileName of uploadedGeminiFiles) {
      ai.files.delete({ name: fileName }).catch(() => {});
    }
  }
}

function formatGeminiError(err: any): { status: number; message: string } {
  const status = typeof err?.status === 'number' ? err.status : 500;
  const message =
    status === 403 || status === 400
      ? `Gemini API error (${status}): ${err?.message || 'Check your GEMINI_API_KEY in Settings > Secrets.'}`
      : status === 429
        ? 'Rate limit or quota exceeded (429). Please retry shortly or check Settings > Secrets.'
        : err?.message || 'Failed to analyze audio sample.';
  return { status: status >= 400 && status < 600 ? status : 500, message };
}

const app = express();
const jsonParser = express.json({ limit: '50mb' });
const binaryChunkParser = express.raw({ type: 'application/octet-stream', limit: '4mb' });

// 1. Chunked binary upload init (bypasses proxy request body caps)
app.post('/api/qc/uploads', jsonParser, (req: Request, res: Response) => {
  const { name, mimeType, totalBytes, reusable } = req.body || {};
  if (!name || typeof totalBytes !== 'number' || totalBytes <= 0) {
    res.status(400).json({ error: 'Invalid upload metadata.' });
    return;
  }
  const id = crypto.randomUUID();
  uploadStore.set(id, {
    id,
    name: String(name),
    mimeType: String(mimeType || 'audio/wav'),
    totalBytes,
    chunks: [],
    receivedBytes: 0,
    completed: false,
    reusable: Boolean(reusable),
    createdAt: Date.now(),
  });
  res.json({ uploadId: id });
});

// 2. Receive binary chunk (1.5 MB each)
app.post('/api/qc/uploads/:uploadId/chunk', binaryChunkParser, (req: Request, res: Response) => {
  const uploadId = String(req.params.uploadId || '');
  const rec = uploadStore.get(uploadId);
  if (!rec) {
    res.status(404).json({ error: 'Upload session not found or expired.' });
    return;
  }
  const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
  rec.chunks.push(chunk);
  rec.receivedBytes += chunk.length;
  if (req.query.final === '1' || rec.receivedBytes >= rec.totalBytes) {
    rec.completed = true;
  }
  res.json({ receivedBytes: rec.receivedBytes, completed: rec.completed });
});

// 3. Start async QC job (returns immediately so proxy never times out)
app.post('/api/qc/jobs', jsonParser, (req: Request, res: Response) => {
  const { targetUploadId, referenceUploadId, referenceScript, dspMetrics, targetWords } = req.body || {};
  const targetRec = uploadStore.get(String(targetUploadId || ''));
  if (!targetRec) {
    res.status(404).json({ error: 'Uploaded target audio session not found. Please retry.' });
    return;
  }
  const refRec = referenceUploadId ? uploadStore.get(String(referenceUploadId)) : undefined;

  const targetBuffer = Buffer.concat(targetRec.chunks);
  const referenceBuffer = refRec ? Buffer.concat(refRec.chunks) : null;

  if (!targetRec.reusable) uploadStore.delete(targetRec.id);
  if (refRec && !refRec.reusable) uploadStore.delete(refRec.id);

  // Assemble Target Word variation audio buffers
  const resolvedTargetWords: TargetWordPayloadItem[] = [];
  if (Array.isArray(targetWords)) {
    for (const tw of targetWords) {
      const word = String(tw?.word || '').trim();
      const ipa = String(tw?.ipa || '').trim();
      if (!word) continue;
      const variations: TargetWordPayloadItem['variations'] = [];
      if (Array.isArray(tw?.variations)) {
        for (const v of tw.variations) {
          const vRec = uploadStore.get(String(v?.uploadId || ''));
          if (!vRec) continue;
          variations.push({
            name: String(v?.name || vRec.name),
            mimeType: vRec.mimeType,
            buffer: Buffer.concat(vRec.chunks),
          });
          if (!vRec.reusable) uploadStore.delete(vRec.id);
        }
      }
      resolvedTargetWords.push({ word, ipa, variations });
    }
  }

  const jobId = crypto.randomUUID();
  const job: QcJobRecord = {
    id: jobId,
    status: 'processing',
    stage: 'Preparing audio for acoustic & linguistic inspection...',
    createdAt: Date.now(),
  };
  jobStore.set(jobId, job);

  runQcAnalysis(
    {
      targetAudioName: targetRec.name,
      targetMimeType: targetRec.mimeType,
      targetBuffer,
      referenceAudioName: refRec?.name,
      referenceMimeType: refRec?.mimeType,
      referenceBuffer,
      referenceScript: typeof referenceScript === 'string' ? referenceScript : '',
      dspMetrics: dspMetrics || null,
      targetWords: resolvedTargetWords,
    },
    (stage) => {
      job.stage = stage;
    },
  )
    .then((report) => {
      job.status = 'completed';
      job.stage = 'Completed';
      job.report = report;
    })
    .catch((err) => {
      console.error('QC job error:', err);
      const formatted = formatGeminiError(err);
      job.status = 'error';
      job.error = formatted.message;
    });

  res.status(202).json({ jobId });
});

// 4. Poll QC job status
app.get('/api/qc/jobs/:jobId', (req: Request, res: Response) => {
  const job = jobStore.get(String(req.params.jobId || ''));
  if (!job) {
    res.status(404).json({ error: 'QC job not found or expired.' });
    return;
  }
  if (job.status === 'completed') {
    const report = job.report;
    jobStore.delete(job.id);
    res.json({ status: 'completed', report });
    return;
  }
  if (job.status === 'error') {
    const error = job.error;
    jobStore.delete(job.id);
    res.json({ status: 'error', error });
    return;
  }
  res.json({ status: 'processing', stage: job.stage });
});

// Direct synchronous endpoint (kept for small payloads / compatibility)
app.post('/api/qc/analyze', jsonParser, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    if (!body?.targetAudio?.base64 || !body?.targetAudio?.mimeType) {
      res.status(400).json({ error: 'Missing target audio file data.' });
      return;
    }

    const report = await runQcAnalysis({
      targetAudioName: String(body.targetAudio.name || 'audio.wav'),
      targetMimeType: String(body.targetAudio.mimeType),
      targetBuffer: Buffer.from(body.targetAudio.base64, 'base64'),
      referenceAudioName: body.referenceAudio?.name,
      referenceMimeType: body.referenceAudio?.mimeType,
      referenceBuffer: body.referenceAudio?.base64
        ? Buffer.from(body.referenceAudio.base64, 'base64')
        : null,
      referenceScript: typeof body.referenceScript === 'string' ? body.referenceScript : '',
      dspMetrics: body.dspMetrics || null,
    });

    res.json({ report });
  } catch (err: any) {
    console.error('QC analyze error:', err);
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// Always return JSON for /api/* errors instead of Express default HTML error pages
app.use('/api', (err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status = typeof err?.status === 'number' ? err.status : 500;
  res.status(status).json({ error: err?.message || 'Unexpected API error.' });
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API route not found.' });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Aitoreya TTS QC server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
