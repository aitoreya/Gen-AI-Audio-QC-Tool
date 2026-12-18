export type MetricKey =
  | 'emotionalAccuracy'
  | 'nonVerbalsAccuracy'
  | 'prosodyAccuracy'
  | 'pronunciationAccuracy'
  | 'audioGenerationAccuracy'
  | 'speakerSimilarity'
  | 'accentCheck'
  | 'backgroundNoise'
  | 'speechSignalQuality'
  | 'clicksAndPops';

export interface DspTransientEvent {
  timeSec: number;
  strengthDb: number;
  kind: 'click_or_pop' | 'discontinuity' | 'clipping';
}

export interface DspMetrics {
  durationSec: number;
  sampleRate: number;
  channels: number;
  integratedLufs: number;
  noiseFloorLufs: number;
  noiseFloorMethod: 'pauses' | 'inter_syllabic' | 'digital_silence';
  truePeakDb: number;
  clippedSamples: number;
  dynamicRangeLu: number;
  highFreqCutoffHz: number;
  silenceRatio: number;
  waveformPeaks: number[];
  transientCandidates: DspTransientEvent[];
}

export interface MetricResult {
  key: MetricKey;
  label: string;
  score: number | null; // 0.0 to 5.0, or null if skipped (e.g. missing script / ref audio)
  status: 'pass' | 'warn' | 'fail' | 'skipped';
  summary: string;
  findings: string[];
  timestamps: Array<{
    timeSec: number;
    label: string;
    severity: 'info' | 'warn' | 'critical';
  }>;
}

export interface WordDiffToken {
  word: string;
  type: 'match' | 'missing' | 'added';
}

export interface ScriptComparisonResult {
  hasReferenceScript: boolean;
  transcribedText: string;
  missingWords: string[];
  addedWords: string[];
  wordAccuracyPct: number | null;
  diffTokens: WordDiffToken[];
}

export interface AccentAnalysis {
  detectedAccent: string;
  consistency: 'Consistent' | 'Minor Drift' | 'Inconsistent';
  matchesReferenceAccent: boolean | null;
  notes: string;
}

export interface TargetWordAudioVariation {
  id: string;
  file: File;
  name: string;
  sizeBytes: number;
  mimeType: string;
  objectUrl: string;
}

export interface TargetWordReferenceEntry {
  id: string;
  word: string;
  ipa: string;
  variations: TargetWordAudioVariation[];
}

export interface TargetWordVariationMatch {
  variationName: string;
  score: number; // 0.0 to 5.0
  notes: string;
}

export interface TargetWordInstanceResult {
  instanceIndex: number;
  timeSec: number;
  spokenContext: string;
  ipaScore: number | null; // 0.0 to 5.0
  ipaNotes: string;
  matchedVariationName: string | null; // null or "No Match" when 0 match
  instanceReferenceScore: number | null; // 0.0 to 5.0
  variationScores: TargetWordVariationMatch[];
}

export interface TargetWordBreakdown {
  word: string;
  ipa: string;
  scriptOccurrences: number;
  audioOccurrences: number;
  uploadedVariationNames: string[];
  wordIpaScore: number | null;
  wordReferenceScore: number | null;
  wordMeanScore: number | null;
  instances: TargetWordInstanceResult[];
  notes: string;
}

export interface PronunciationDetails {
  generalScore: number | null; // A - unchanged General Pronunciation Accuracy
  targetWordsIpaScore: number | null; // B - Target Words IPA Score
  targetWordsReferenceScore: number | null; // C - Target Words Reference Score
  targetWordsAccuracyMean: number | null; // D - Average of B and C
  combinedPronunciationScore: number | null; // (A + D) / 2 when target words evaluated, else A
  targetWordBreakdowns: TargetWordBreakdown[];
}

export interface QcReport {
  overallScore: number;
  verdict: 'Approved' | 'Needs Review' | 'Rejected';
  executiveSummary: string;
  metrics: Record<MetricKey, MetricResult>;
  pronunciationDetails: PronunciationDetails;
  scriptComparison: ScriptComparisonResult;
  accentAnalysis: AccentAnalysis;
  analyzedAt: string;
  modelUsed: string;
}

export interface AudioSampleItem {
  id: string;
  file: File;
  name: string;
  sizeBytes: number;
  mimeType: string;
  objectUrl: string;
  dsp: DspMetrics | null;
  dspError?: string;
  referenceScriptOverride?: string;
  status: 'queued' | 'analyzing' | 'completed' | 'error';
  analysisStage?: string;
  errorMessage?: string;
  report: QcReport | null;
}

export interface ReferenceAudioItem {
  file: File;
  name: string;
  sizeBytes: number;
  mimeType: string;
  objectUrl: string;
  dsp: DspMetrics | null;
}
