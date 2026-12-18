import React, { useEffect, useRef, useState } from 'react';
import mammoth from 'mammoth';
import {
  AudioLines,
  FileText,
  Loader2,
  Moon,
  Play,
  Square,
  Sun,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import type {
  AudioSampleItem,
  MetricKey,
  ReferenceAudioItem,
  TargetWordReferenceEntry,
} from './types/qc';
import { analyzeAudioDsp, formatTimeSec } from './utils/audioDsp';
import { WaveformPlayer } from './components/WaveformPlayer';
import { ScoreRadarChart } from './components/ScoreRadarChart';
import { WordDiffPanel } from './components/WordDiffPanel';
import { MetricScoreTable } from './components/MetricScoreTable';
import { BatchComparisonView } from './components/BatchComparisonView';
import { RubricReferenceView } from './components/RubricReferenceView';
import { PronunciationReferenceEditor } from './components/PronunciationReferenceEditor';
import { PronunciationBreakdownPanel } from './components/PronunciationBreakdownPanel';

type ActiveView = 'inspector' | 'batch' | 'rubric';
const LEXICON_STORAGE_KEY = 'aitoreya_pronunciation_lexicon_v1';

function inferAudioMimeType(file: File): string {
  if (file.type && file.type.startsWith('audio/')) return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'wav':
      return 'audio/wav';
    case 'mp3':
      return 'audio/mpeg';
    case 'flac':
      return 'audio/flac';
    case 'ogg':
    case 'oga':
      return 'audio/ogg';
    case 'm4a':
    case 'aac':
      return 'audio/mp4';
    case 'webm':
      return 'audio/webm';
    default:
      return 'audio/wav';
  }
}

async function parseJsonResponse<T = any>(response: Response): Promise<T> {
  const raw = await response.text();
  if (!raw.trim()) {
    throw new Error(`Server returned an empty response (HTTP ${response.status}).`);
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    const titleMatch = raw.match(/<title[^>]*>([^<]+)<\/title>/i);
    const detail = titleMatch ? titleMatch[1].trim() : raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
    throw new Error(`HTTP ${response.status}: ${detail || 'Server returned an unexpected HTML response.'}`);
  }
}

async function uploadFileInChunks(
  file: File,
  mimeType: string,
  onProgress?: (pct: number) => void,
  reusable = false,
): Promise<string> {
  const initRes = await fetch('/api/qc/uploads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: file.name,
      mimeType,
      totalBytes: file.size,
      reusable,
    }),
  });
  const initData = await parseJsonResponse<{ uploadId?: string; error?: string }>(initRes);
  if (!initRes.ok || !initData.uploadId) {
    throw new Error(initData.error || `Failed to initialize upload (HTTP ${initRes.status}).`);
  }

  const chunkSize = 1500 * 1024; // 1.5 MB chunks stay well below any proxy payload limit
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

  for (let idx = 0; idx < totalChunks; idx++) {
    const start = idx * chunkSize;
    const end = Math.min(file.size, start + chunkSize);
    const slice = file.slice(start, end);
    const isFinal = idx === totalChunks - 1 ? '1' : '0';

    const chunkRes = await fetch(
      `/api/qc/uploads/${encodeURIComponent(initData.uploadId)}/chunk?final=${isFinal}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: slice,
      },
    );
    const chunkData = await parseJsonResponse<{ error?: string }>(chunkRes);
    if (!chunkRes.ok) {
      throw new Error(chunkData.error || `Chunk upload failed (HTTP ${chunkRes.status}).`);
    }
    onProgress?.(Math.round(((idx + 1) / totalChunks) * 100));
  }

  return initData.uploadId;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function App() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('aitoreya_theme') === 'dark';
    }
    return false;
  });

  const [activeView, setActiveView] = useState<ActiveView>('inspector');
  const [samples, setSamples] = useState<AudioSampleItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [referenceAudio, setReferenceAudio] = useState<ReferenceAudioItem | null>(null);
  const [referenceScript, setReferenceScript] = useState<string>('');
  const [targetWords, setTargetWords] = useState<TargetWordReferenceEntry[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(LEXICON_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((item: any, idx: number) => ({
          id: `tw-saved-${idx}-${Date.now()}`,
          word: String(item?.word || ''),
          ipa: String(item?.ipa || ''),
          variations: [],
        }))
        .filter((e) => e.word.trim().length > 0 || e.ipa.trim().length > 0);
    } catch {
      return [];
    }
  });
  const [isBatchRunning, setIsBatchRunning] = useState<boolean>(false);
  const [isRefPlaying, setIsRefPlaying] = useState<boolean>(false);
  const [scriptFileError, setScriptFileError] = useState<string | null>(null);
  const [seekRequest, setSeekRequest] = useState<{ timeSec: number; nonce: number } | null>(null);

  const targetInputRef = useRef<HTMLInputElement | null>(null);
  const refAudioInputRef = useRef<HTMLInputElement | null>(null);
  const scriptInputRef = useRef<HTMLInputElement | null>(null);
  const refPreviewAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
      localStorage.setItem('aitoreya_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('aitoreya_theme', 'light');
    }
  }, [isDark]);

  // Persist Target Words and IPA spellings in localStorage
  useEffect(() => {
    try {
      const serializable = targetWords
        .filter((t) => t.word.trim().length > 0 || t.ipa.trim().length > 0)
        .map((t) => ({ word: t.word, ipa: t.ipa }));
      localStorage.setItem(LEXICON_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // Ignore storage quota errors
    }
  }, [targetWords]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      samples.forEach((s) => URL.revokeObjectURL(s.objectUrl));
      if (referenceAudio) URL.revokeObjectURL(referenceAudio.objectUrl);
      targetWords.forEach((tw) =>
        tw.variations.forEach((v) => URL.revokeObjectURL(v.objectUrl)),
      );
    };
  }, []);

  const selectedSample = samples.find((s) => s.id === selectedId) ?? samples[0] ?? null;

  const handleTargetFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);

    const newItems: AudioSampleItem[] = files.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      name: file.name,
      sizeBytes: file.size,
      mimeType: inferAudioMimeType(file),
      objectUrl: URL.createObjectURL(file),
      dsp: null,
      status: 'queued',
      report: null,
    }));

    setSamples((prev) => [...prev, ...newItems]);
    setSelectedId((prev) => prev ?? newItems[0].id);
    setActiveView('inspector');

    // Run client-side ITU-R BS.1770 DSP analysis in parallel
    await Promise.all(
      newItems.map(async (item) => {
        try {
          const dsp = await analyzeAudioDsp(item.file);
          setSamples((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, dsp } : s)),
          );
        } catch (err: any) {
          setSamples((prev) =>
            prev.map((s) =>
              s.id === item.id
                ? { ...s, dspError: err?.message || 'Unable to decode audio waveform' }
                : s,
            ),
          );
        }
      }),
    );
  };

  const handleReferenceAudioFile = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    if (referenceAudio) {
      URL.revokeObjectURL(referenceAudio.objectUrl);
    }
    const nextRef: ReferenceAudioItem = {
      file,
      name: file.name,
      sizeBytes: file.size,
      mimeType: inferAudioMimeType(file),
      objectUrl: URL.createObjectURL(file),
      dsp: null,
    };
    setReferenceAudio(nextRef);
    setIsRefPlaying(false);

    try {
      const dsp = await analyzeAudioDsp(file);
      setReferenceAudio((prev) => (prev && prev.file === file ? { ...prev, dsp } : prev));
    } catch {
      // Non-fatal; playback & Gemini comparison still work
    }
  };

  const handleScriptFile = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    setScriptFileError(null);
    const lowerName = file.name.toLowerCase();

    try {
      if (
        lowerName.endsWith('.docx') ||
        file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ) {
        const arrayBuffer = await file.arrayBuffer();
        const result = await mammoth.extractRawText({ arrayBuffer });
        const extracted = result.value.replace(/\r\n/g, '\n').trim();
        if (!extracted) {
          setScriptFileError('No readable text found inside this .docx document.');
          return;
        }
        setReferenceScript(extracted);
        return;
      }

      if (lowerName.endsWith('.doc')) {
        setScriptFileError('Legacy binary .doc files are not supported—please save as .docx or .txt.');
        return;
      }

      const text = await file.text();
      setReferenceScript(text);
    } catch (err: any) {
      setScriptFileError(err?.message || 'Failed to read script file.');
    }
  };

  const removeSample = (id: string) => {
    setSamples((prev) => {
      const target = prev.find((s) => s.id === id);
      if (target) URL.revokeObjectURL(target.objectUrl);
      const remaining = prev.filter((s) => s.id !== id);
      if (selectedId === id) {
        setSelectedId(remaining[0]?.id ?? null);
      }
      return remaining;
    });
  };

  const setSampleStage = (sampleId: string, analysisStage: string) => {
    setSamples((prev) =>
      prev.map((s) => (s.id === sampleId ? { ...s, analysisStage } : s)),
    );
  };

  const runSingleAudit = async (
    sample: AudioSampleItem,
    reusableCache?: Map<File, string>,
  ) => {
    setSamples((prev) =>
      prev.map((s) =>
        s.id === sample.id
          ? { ...s, status: 'analyzing', analysisStage: 'Uploading target audio...', errorMessage: undefined }
          : s,
      ),
    );

    try {
      let dsp = sample.dsp;
      if (!dsp && !sample.dspError) {
        try {
          dsp = await analyzeAudioDsp(sample.file);
        } catch {
          dsp = null;
        }
      }

      const targetUploadId = await uploadFileInChunks(sample.file, sample.mimeType, (pct) => {
        setSampleStage(sample.id, `Uploading target audio (${pct}%)...`);
      });

      const getOrUploadReusable = async (
        file: File,
        mimeType: string,
        onProgress?: (pct: number) => void,
      ): Promise<string> => {
        if (reusableCache?.has(file)) {
          return reusableCache.get(file)!;
        }
        const uploadId = await uploadFileInChunks(file, mimeType, onProgress, Boolean(reusableCache));
        reusableCache?.set(file, uploadId);
        return uploadId;
      };

      let referenceUploadId: string | null = null;
      if (referenceAudio) {
        setSampleStage(sample.id, 'Uploading reference speaker audio...');
        referenceUploadId = await getOrUploadReusable(
          referenceAudio.file,
          referenceAudio.mimeType,
          (pct) => {
            setSampleStage(sample.id, `Uploading reference speaker audio (${pct}%)...`);
          },
        );
      }

      const activeTargetWords = targetWords.filter((tw) => tw.word.trim().length > 0);
      const targetWordsPayload: Array<{
        word: string;
        ipa: string;
        variations: Array<{ uploadId: string; name: string }>;
      }> = [];

      if (activeTargetWords.length > 0) {
        setSampleStage(
          sample.id,
          `Uploading Target Word reference variations (${activeTargetWords.length} word${activeTargetWords.length === 1 ? '' : 's'})...`,
        );
        for (const tw of activeTargetWords) {
          const uploadedVars: Array<{ uploadId: string; name: string }> = [];
          for (const v of tw.variations) {
            const vUploadId = await getOrUploadReusable(v.file, v.mimeType);
            uploadedVars.push({ uploadId: vUploadId, name: v.name });
          }
          targetWordsPayload.push({
            word: tw.word.trim(),
            ipa: tw.ipa.trim(),
            variations: uploadedVars,
          });
        }
      }

      setSampleStage(sample.id, 'Starting QC audit job...');
      const jobStartRes = await fetch('/api/qc/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUploadId,
          referenceUploadId,
          referenceScript: referenceScript.trim(),
          dspMetrics: dsp,
          targetWords: targetWordsPayload,
        }),
      });
      const jobStartData = await parseJsonResponse<{ jobId?: string; error?: string }>(jobStartRes);
      if (!jobStartRes.ok || !jobStartData.jobId) {
        throw new Error(jobStartData.error || `Failed to start audit job (HTTP ${jobStartRes.status}).`);
      }

      const jobId = jobStartData.jobId;
      while (true) {
        await new Promise((r) => setTimeout(r, 1200));
        const pollRes = await fetch(`/api/qc/jobs/${encodeURIComponent(jobId)}`);
        const pollData = await parseJsonResponse<{
          status: 'processing' | 'completed' | 'error';
          stage?: string;
          report?: any;
          error?: string;
        }>(pollRes);

        if (!pollRes.ok) {
          throw new Error(pollData.error || `Polling failed (HTTP ${pollRes.status}).`);
        }

        if (pollData.status === 'completed' && pollData.report) {
          setSamples((prev) =>
            prev.map((s) =>
              s.id === sample.id
                ? { ...s, dsp, status: 'completed', analysisStage: undefined, report: pollData.report }
                : s,
            ),
          );
          break;
        }

        if (pollData.status === 'error') {
          throw new Error(pollData.error || 'Audit failed on server.');
        }

        if (pollData.stage) {
          setSampleStage(sample.id, pollData.stage);
        }
      }
    } catch (err: any) {
      setSamples((prev) =>
        prev.map((s) =>
          s.id === sample.id
            ? {
                ...s,
                status: 'error',
                analysisStage: undefined,
                errorMessage: err?.message || 'Unexpected error during audio QC audit.',
              }
            : s,
        ),
      );
    }
  };

  const handleRunActiveAudit = async () => {
    if (!selectedSample) {
      targetInputRef.current?.click();
      return;
    }
    setActiveView('inspector');
    await runSingleAudit(selectedSample);
  };

  const handleRunBatchAudit = async () => {
    if (samples.length === 0 || isBatchRunning) return;
    setIsBatchRunning(true);
    const batchReusableUploads = new Map<File, string>();
    try {
      for (const sample of samples) {
        await runSingleAudit(sample, batchReusableUploads);
      }
    } finally {
      setIsBatchRunning(false);
    }
  };

  const exportCsv = () => {
    const audited = samples.filter((s) => s.report !== null);
    if (audited.length === 0) return;

    const metricOrder: MetricKey[] = [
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

    const headers = [
      'File',
      'Verdict',
      'Overall_Score',
      'Integrated_LUFS',
      'Noise_Floor_LUFS',
      'True_Peak_dBTP',
      'Detected_Accent',
      'Missing_Words',
      'Added_Words',
      'Pronunciation_General_A',
      'Pronunciation_IPA_B',
      'Pronunciation_Ref_C',
      'Pronunciation_Target_Mean_D',
      'Pronunciation_Combined',
      ...metricOrder,
    ];

    const rows = audited.map((item) => {
      const r = item.report!;
      const pd = r.pronunciationDetails;
      const fmtOpt = (n: number | null | undefined) =>
        n !== null && n !== undefined ? n.toFixed(1) : 'N/A';
      const cols = [
        `"${item.name.replace(/"/g, '""')}"`,
        r.verdict,
        r.overallScore.toFixed(1),
        item.dsp ? item.dsp.integratedLufs.toFixed(1) : '',
        item.dsp ? item.dsp.noiseFloorLufs.toFixed(1) : '',
        item.dsp ? item.dsp.truePeakDb.toFixed(1) : '',
        `"${r.accentAnalysis.detectedAccent.replace(/"/g, '""')}"`,
        `"${r.scriptComparison.missingWords.join(' ').replace(/"/g, '""')}"`,
        `"${r.scriptComparison.addedWords.join(' ').replace(/"/g, '""')}"`,
        fmtOpt(pd?.generalScore),
        fmtOpt(pd?.targetWordsIpaScore),
        fmtOpt(pd?.targetWordsReferenceScore),
        fmtOpt(pd?.targetWordsAccuracyMean),
        fmtOpt(pd?.combinedPronunciationScore),
        ...metricOrder.map((k) => {
          const val = r.metrics[k]?.score;
          return val !== null && val !== undefined ? val.toFixed(1) : 'N/A';
        }),
      ];
      return cols.join(',');
    });

    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aitoreya-tts-qc-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportJson = () => {
    const audited = samples.filter((s) => s.report !== null);
    if (audited.length === 0) return;
    const payload = audited.map((item) => ({
      fileName: item.name,
      sizeBytes: item.sizeBytes,
      dspTelemetry: item.dsp,
      referenceAudio: referenceAudio?.name || null,
      referenceScript: referenceScript.trim() || null,
      pronunciationReferenceLexicon: targetWords
        .filter((t) => t.word.trim().length > 0)
        .map((t) => ({
          word: t.word.trim(),
          ipa: t.ipa.trim(),
          variationFiles: t.variations.map((v) => v.name),
        })),
      report: item.report,
    }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aitoreya-tts-qc-report-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleRefPreview = () => {
    const el = refPreviewAudioRef.current;
    if (!el) return;
    if (isRefPlaying) {
      el.pause();
      setIsRefPlaying(false);
    } else {
      el.play().then(() => setIsRefPlaying(true)).catch(() => {});
    }
  };

  const completedCount = samples.filter((s) => s.report !== null).length;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#0B0E17] text-slate-900 dark:text-slate-100">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-14 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0E17]/95 backdrop-blur-sm px-6 flex items-center justify-between gap-8">
        {/* Zone 1: Single text wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveView('inspector');
          }}
          className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
        >
          Aitoreya TTS QC
        </a>

        {/* Zone 2: 4 clean single-line nav links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
          <button
            type="button"
            onClick={() => setActiveView('inspector')}
            className={`whitespace-nowrap shrink-0 py-1 transition-colors hover:text-slate-900 dark:hover:text-slate-100 ${
              activeView === 'inspector'
                ? 'text-slate-900 dark:text-slate-100 underline underline-offset-8 decoration-2 decoration-blue-600 dark:decoration-cyan-400'
                : ''
            }`}
          >
            Inspector
          </button>
          <button
            type="button"
            onClick={() => setActiveView('batch')}
            className={`whitespace-nowrap shrink-0 py-1 transition-colors hover:text-slate-900 dark:hover:text-slate-100 ${
              activeView === 'batch'
                ? 'text-slate-900 dark:text-slate-100 underline underline-offset-8 decoration-2 decoration-blue-600 dark:decoration-cyan-400'
                : ''
            }`}
          >
            Batch Matrix
          </button>
          <button
            type="button"
            onClick={() => setActiveView('rubric')}
            className={`whitespace-nowrap shrink-0 py-1 transition-colors hover:text-slate-900 dark:hover:text-slate-100 ${
              activeView === 'rubric'
                ? 'text-slate-900 dark:text-slate-100 underline underline-offset-8 decoration-2 decoration-blue-600 dark:decoration-cyan-400'
                : ''
            }`}
          >
            Rubric &amp; LUFS
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={completedCount === 0}
            className="whitespace-nowrap shrink-0 py-1 transition-colors hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-40"
          >
            Export CSV
          </button>
        </nav>

        {/* Zone 3: 1 primary CTA */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={handleRunActiveAudit}
            disabled={selectedSample?.status === 'analyzing' || isBatchRunning}
            className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-2"
          >
            {selectedSample?.status === 'analyzing' ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Auditing...
              </>
            ) : selectedSample ? (
              'Run QC Audit'
            ) : (
              'Upload Audio'
            )}
          </button>
        </div>
      </header>

      {/* Workspace Sub-Toolbar */}
      <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 px-6 py-2.5 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-400">
          <span className="font-medium text-slate-900 dark:text-slate-200">
            ElevenLabs V4 Acoustic &amp; Linguistic QC
          </span>
          <span aria-hidden="true">·</span>
          <span>{samples.length} sample{samples.length === 1 ? '' : 's'} loaded</span>
          <span aria-hidden="true">·</span>
          <span>{referenceAudio ? `Ref voice: ${referenceAudio.name}` : 'No reference voice'}</span>
          <span aria-hidden="true">·</span>
          <span>{referenceScript.trim() ? 'Script loaded' : 'Standalone mode (no script)'}</span>
        </div>

        <div className="flex items-center gap-2">
          {/* Mobile view selector */}
          <div className="flex md:hidden items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded">
            <button
              type="button"
              onClick={() => setActiveView('inspector')}
              className={`px-2 py-1 rounded text-xs ${activeView === 'inspector' ? 'bg-white dark:bg-slate-900 font-medium' : ''}`}
            >
              Inspector
            </button>
            <button
              type="button"
              onClick={() => setActiveView('batch')}
              className={`px-2 py-1 rounded text-xs ${activeView === 'batch' ? 'bg-white dark:bg-slate-900 font-medium' : ''}`}
            >
              Matrix
            </button>
            <button
              type="button"
              onClick={() => setActiveView('rubric')}
              className={`px-2 py-1 rounded text-xs ${activeView === 'rubric' ? 'bg-white dark:bg-slate-900 font-medium' : ''}`}
            >
              Rubric
            </button>
          </div>

          {samples.length > 1 && (
            <button
              type="button"
              onClick={handleRunBatchAudit}
              disabled={isBatchRunning}
              className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              {isBatchRunning ? 'Running Batch...' : `Audit All (${samples.length})`}
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsDark((d) => !d)}
            className="h-8 w-8 inline-flex items-center justify-center rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            aria-label="Toggle dark mode"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Main Split Studio Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-6 grid grid-cols-1 lg:grid-cols-[380px_1fr] gap-6 items-start">
        {/* Left Input & Calibration Column */}
        <aside className="space-y-5">
          {/* 1. Target ElevenLabs Audio Upload */}
          <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                1. ElevenLabs V4 Audio Samples
              </h2>
              <button
                type="button"
                onClick={() => targetInputRef.current?.click()}
                className="text-xs font-medium text-blue-600 dark:text-cyan-400 hover:underline whitespace-nowrap shrink-0"
              >
                + Add Files
              </button>
            </div>

            <input
              ref={targetInputRef}
              type="file"
              multiple
              accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aac,.webm"
              className="hidden"
              onChange={(e) => {
                handleTargetFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handleTargetFiles(e.dataTransfer.files);
              }}
              onClick={() => targetInputRef.current?.click()}
              className="border border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-cyan-500 rounded-md p-4 text-center cursor-pointer transition-colors bg-slate-50/70 dark:bg-slate-950/40"
            >
              <Upload className="w-5 h-5 mx-auto text-slate-400 mb-1.5" />
              <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                Drop WAV, MP3, FLAC, OGG, or M4A takes
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Supports single or multi-take batch upload
              </div>
            </div>

            {samples.length > 0 && (
              <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                {samples.map((item) => {
                  const isActive = selectedSample?.id === item.id;
                  return (
                    <div
                      key={item.id}
                      onClick={() => {
                        setSelectedId(item.id);
                        setActiveView('inspector');
                      }}
                      className={`py-2.5 px-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-blue-50/70 dark:bg-slate-800/80'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {item.name}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                          <span>{formatBytes(item.sizeBytes)}</span>
                          {item.dsp && (
                            <>
                              <span>·</span>
                              <span>{formatTimeSec(item.dsp.durationSec)}</span>
                              <span>·</span>
                              <span>{item.dsp.integratedLufs} LUFS</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {item.status === 'analyzing' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 dark:text-cyan-400" />
                        ) : item.report ? (
                          <span
                            className={`font-mono text-xs font-semibold ${
                              item.report.overallScore >= 4.0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : item.report.overallScore >= 2.8
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {item.report.overallScore.toFixed(1)}
                          </span>
                        ) : item.status === 'error' ? (
                          <span className="text-[11px] text-red-600 dark:text-red-400">Err</span>
                        ) : (
                          <span className="text-[11px] text-slate-400">Ready</span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeSample(item.id);
                          }}
                          className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          aria-label={`Remove ${item.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 2. Reference Speaker Audio (Speaker Similarity Check) */}
          <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-4">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  2. Reference Speaker Audio
                </h2>
              </div>
              {referenceAudio && (
                <button
                  type="button"
                  onClick={() => {
                    if (refPreviewAudioRef.current) refPreviewAudioRef.current.pause();
                    URL.revokeObjectURL(referenceAudio.objectUrl);
                    setReferenceAudio(null);
                    setIsRefPlaying(false);
                  }}
                  className="text-xs text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                >
                  Clear
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
              Required for Speaker Similarity Check (0–5 voice identity match) and Reference Accent verification.
            </p>

            <input
              ref={refAudioInputRef}
              type="file"
              accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aac,.webm"
              className="hidden"
              onChange={(e) => {
                handleReferenceAudioFile(e.target.files);
                e.target.value = '';
              }}
            />

            {!referenceAudio ? (
              <button
                type="button"
                onClick={() => refAudioInputRef.current?.click()}
                className="w-full py-2.5 px-3 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                Upload Reference Speaker Sample
              </button>
            ) : (
              <div className="p-2.5 rounded-md bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <audio
                  ref={refPreviewAudioRef}
                  src={referenceAudio.objectUrl}
                  onEnded={() => setIsRefPlaying(false)}
                />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                    {referenceAudio.name}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {formatBytes(referenceAudio.sizeBytes)}
                    {referenceAudio.dsp ? ` · ${formatTimeSec(referenceAudio.dsp.durationSec)}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={toggleRefPreview}
                  className="h-7 w-7 shrink-0 inline-flex items-center justify-center rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label={isRefPlaying ? 'Stop reference audio' : 'Play reference audio'}
                >
                  {isRefPlaying ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                </button>
              </div>
            )}
          </section>

          {/* 3. Optional Reference Script */}
          <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-4">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  3. Reference Script (Optional)
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => scriptInputRef.current?.click()}
                  className="text-xs text-blue-600 dark:text-cyan-400 hover:underline whitespace-nowrap"
                >
                  Upload .txt / .docx
                </button>
                {referenceScript && (
                  <button
                    type="button"
                    onClick={() => {
                      setReferenceScript('');
                      setScriptFileError(null);
                    }}
                    className="text-xs text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <input
              ref={scriptInputRef}
              type="file"
              accept=".txt,.srt,.md,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="hidden"
              onChange={(e) => {
                handleScriptFile(e.target.files);
                e.target.value = '';
              }}
            />

            <textarea
              value={referenceScript}
              onChange={(e) => {
                setReferenceScript(e.target.value);
                if (scriptFileError) setScriptFileError(null);
              }}
              rows={6}
              placeholder="Paste the ElevenLabs V4 script here or upload a .txt / .docx file (e.g., [sigh] Wait—are you serious right now?). Leave blank for script-free acoustic QC."
              className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 p-2.5 text-xs leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 dark:focus:ring-cyan-500"
            />
            {scriptFileError && (
              <p className="text-[11px] text-red-600 dark:text-red-400 mt-1.5">
                {scriptFileError}
              </p>
            )}
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
              Supports .docx, .txt, .srt, and .md scripts. Used for Emotion, Non-verbals ([cough], [sigh], stuttering), Prosody, Pronunciation, and Added/Missing Word detection.
            </p>
          </section>

          {/* 4. Pronunciation Reference (Target Words, IPA & Audio Variations) */}
          <PronunciationReferenceEditor
            entries={targetWords}
            onChange={setTargetWords}
            inferAudioMimeType={inferAudioMimeType}
          />
        </aside>

        {/* Right Analytical Stage */}
        <div className="min-w-0 space-y-5">
          {activeView === 'batch' ? (
            <BatchComparisonView
              samples={samples}
              onSelectSample={(id) => {
                setSelectedId(id);
                setActiveView('inspector');
              }}
              onExportCsv={exportCsv}
              onExportJson={exportJson}
            />
          ) : activeView === 'rubric' ? (
            <RubricReferenceView />
          ) : !selectedSample ? (
            <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-12 text-center">
              <div className="w-11 h-11 rounded-lg bg-slate-100 dark:bg-slate-800 text-blue-600 dark:text-cyan-400 inline-flex items-center justify-center mb-4">
                <AudioLines className="w-5 h-5" />
              </div>
              <h1 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100 text-balance">
                ElevenLabs V4 TTS &amp; Generative Audio Quality Control
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-xl mx-auto mt-2 leading-relaxed">
                Upload generated audio files to measure ITU-R BS.1770 LUFS loudness, noise floor, spectral signal quality, clicks and pops, accent consistency, speaker similarity, and word-level script fidelity.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => targetInputRef.current?.click()}
                  className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors"
                >
                  Select Target Audio Files
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('rubric')}
                  className="px-4 py-2 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  View Scoring Rubric
                </button>
              </div>
            </section>
          ) : (
            <>
              {/* Waveform Player & A/B Reference Deck */}
              <WaveformPlayer
                targetUrl={selectedSample.objectUrl}
                targetName={selectedSample.name}
                targetDsp={selectedSample.dsp}
                referenceUrl={referenceAudio?.objectUrl}
                referenceName={referenceAudio?.name}
                referenceDsp={referenceAudio?.dsp}
                report={selectedSample.report}
                seekRequest={seekRequest}
                isDark={isDark}
              />

              {/* Acoustic DSP Telemetry Strip */}
              {selectedSample.dsp && (
                <section className="grid grid-cols-2 sm:grid-cols-4 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
                  <div className="p-4">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Integrated Speech Level
                    </div>
                    <div className="font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1">
                      {selectedSample.dsp.integratedLufs.toFixed(1)}{' '}
                      <span className="text-xs font-normal text-slate-400">LUFS</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      Delta vs -16 LUFS:{' '}
                      {(selectedSample.dsp.integratedLufs - -16) >= 0 ? '+' : ''}
                      {(selectedSample.dsp.integratedLufs - -16).toFixed(1)} LU
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Estimated Noise Floor
                    </div>
                    <div className="font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1">
                      {selectedSample.dsp.noiseFloorLufs.toFixed(1)}{' '}
                      <span className="text-xs font-normal text-slate-400">LUFS</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {selectedSample.dsp.noiseFloorLufs <= -60
                        ? '● Studio silent (≤ -60)'
                        : selectedSample.dsp.noiseFloorLufs >= -20
                          ? '✖ Heavy noise (≥ -20)'
                          : '▲ Measurable floor'}
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      True Peak &amp; Clipping
                    </div>
                    <div className="font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1">
                      {selectedSample.dsp.truePeakDb.toFixed(1)}{' '}
                      <span className="text-xs font-normal text-slate-400">dBTP</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      Clipped samples: {selectedSample.dsp.clippedSamples}
                    </div>
                  </div>

                  <div className="p-4">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Transient Clicks / Bandwidth
                    </div>
                    <div className="font-mono text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1">
                      {selectedSample.dsp.transientCandidates.length}{' '}
                      <span className="text-xs font-normal text-slate-400">candidates</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      BW: {(selectedSample.dsp.highFreqCutoffHz / 1000).toFixed(1)} kHz · DR:{' '}
                      {selectedSample.dsp.dynamicRangeLu.toFixed(1)} LU
                    </div>
                  </div>
                </section>
              )}

              {/* Status / Error / Pending / Report */}
              {selectedSample.status === 'analyzing' && (
                <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-8 text-center">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto text-blue-600 dark:text-cyan-400 mb-3" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Auditing &ldquo;{selectedSample.name}&rdquo;
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {selectedSample.analysisStage ||
                      'Evaluating emotional delivery, prosody, non-verbals, word alignment, speaker similarity, accent, noise floor, signal quality, and clicks/pops...'}
                  </p>
                </section>
              )}

              {selectedSample.status === 'error' && (
                <section className="border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-red-700 dark:text-red-400">
                      ✖ QC Audit Failed
                    </h3>
                    <p className="text-xs text-red-600 dark:text-red-300 mt-1">
                      {selectedSample.errorMessage}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => runSingleAudit(selectedSample)}
                    className="px-3 py-1.5 text-xs font-medium rounded bg-red-600 hover:bg-red-700 text-white transition-colors"
                  >
                    Retry Audit
                  </button>
                </section>
              )}

              {selectedSample.status === 'queued' && !selectedSample.report && (
                <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-8 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Audio Ready for Quality Control
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      DSP waveform and LUFS metrics are computed. Click Run QC Audit to execute full 10-dimension scoring.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => runSingleAudit(selectedSample)}
                    className="px-4 py-2 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    Run QC Audit
                  </button>
                </section>
              )}

              {selectedSample.report && (
                <>
                  {/* Overall Verdict + Radar Calibration Split */}
                  <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-5 grid grid-cols-1 md:grid-cols-[1fr_320px] gap-6 items-stretch">
                    <div className="flex flex-col justify-between space-y-4">
                      <div>
                        <div className="flex flex-wrap items-baseline justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                          <div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              Overall Calibration Score
                            </div>
                            <div className="font-mono text-3xl font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                              {selectedSample.report.overallScore.toFixed(1)}{' '}
                              <span className="text-sm font-normal text-slate-400">/ 5.0</span>
                            </div>
                          </div>

                          <div className="text-right">
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              QC Verdict
                            </div>
                            <div
                              className={`text-sm font-semibold mt-0.5 ${
                                selectedSample.report.verdict === 'Approved'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : selectedSample.report.verdict === 'Needs Review'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {selectedSample.report.verdict === 'Approved'
                                ? '● Approved'
                                : selectedSample.report.verdict === 'Needs Review'
                                  ? '▲ Needs Review'
                                  : '✖ Rejected'}
                            </div>
                          </div>
                        </div>

                        <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed mt-4">
                          {selectedSample.report.executiveSummary}
                        </p>
                      </div>

                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                        <div>
                          Accent:{' '}
                          <strong className="text-slate-800 dark:text-slate-200">
                            {selectedSample.report.accentAnalysis.detectedAccent}
                          </strong>{' '}
                          ({selectedSample.report.accentAnalysis.consistency})
                        </div>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={exportCsv}
                            className="text-blue-600 dark:text-cyan-400 hover:underline font-medium"
                          >
                            Download CSV
                          </button>
                          <button
                            type="button"
                            onClick={exportJson}
                            className="text-blue-600 dark:text-cyan-400 hover:underline font-medium"
                          >
                            Download JSON
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="border-t md:border-t-0 md:border-l border-slate-100 dark:border-slate-800 pt-4 md:pt-0 md:pl-4 flex items-center justify-center">
                      <ScoreRadarChart metrics={selectedSample.report.metrics} isDark={isDark} />
                    </div>
                  </section>

                  {/* Word-level Transcript & Script Diff */}
                  <WordDiffPanel
                    comparison={selectedSample.report.scriptComparison}
                    referenceScript={referenceScript}
                  />

                  {/* Pronunciation Reference Breakdown (A, B, C, D & Instance Variations) */}
                  {selectedSample.report.pronunciationDetails && (
                    <PronunciationBreakdownPanel
                      details={selectedSample.report.pronunciationDetails}
                      sampleName={selectedSample.name}
                      modelUsed={selectedSample.report.modelUsed}
                      analyzedAt={selectedSample.report.analyzedAt}
                      onSeekTo={(timeSec) =>
                        setSeekRequest({ timeSec, nonce: Date.now() })
                      }
                    />
                  )}

                  {/* 10-Dimension Detailed Breakdown */}
                  <MetricScoreTable
                    report={selectedSample.report}
                    dsp={selectedSample.dsp}
                    onSeekTo={(timeSec) =>
                      setSeekRequest({ timeSec, nonce: Date.now() })
                    }
                  />
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}

export default App;
