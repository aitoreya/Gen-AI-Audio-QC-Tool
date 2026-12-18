import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Volume2 } from 'lucide-react';
import type { DspMetrics, MetricKey, QcReport } from '../types/qc';
import { formatTimeSec } from '../utils/audioDsp';

interface TimelineMarker {
  timeSec: number;
  label: string;
  severity: 'info' | 'warn' | 'critical';
  source: string;
}

interface WaveformPlayerProps {
  targetUrl: string;
  targetName: string;
  targetDsp: DspMetrics | null;
  referenceUrl?: string | null;
  referenceName?: string | null;
  referenceDsp?: DspMetrics | null;
  report: QcReport | null;
  seekRequest: { timeSec: number; nonce: number } | null;
  isDark: boolean;
}

export const WaveformPlayer: React.FC<WaveformPlayerProps> = ({
  targetUrl,
  targetName,
  targetDsp,
  referenceUrl,
  referenceName,
  referenceDsp,
  report,
  seekRequest,
  isDark,
}) => {
  const [activeDeck, setActiveDeck] = useState<'target' | 'reference'>('target');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeUrl = activeDeck === 'reference' && referenceUrl ? referenceUrl : targetUrl;
  const activeDsp = activeDeck === 'reference' && referenceUrl ? referenceDsp : targetDsp;

  // Reset to target deck if reference audio is removed
  useEffect(() => {
    if (activeDeck === 'reference' && !referenceUrl) {
      setActiveDeck('target');
    }
  }, [activeDeck, referenceUrl]);

  // Reset playback state when switching files or decks
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.pause();
    audio.currentTime = 0;
    setIsPlaying(false);
    setCurrentTime(0);
  }, [activeUrl]);

  // Handle external seek requests (e.g. clicking a click/pop timestamp)
  useEffect(() => {
    if (!seekRequest || !audioRef.current) return;
    if (activeDeck !== 'target') {
      setActiveDeck('target');
    }
    const audio = audioRef.current;
    const targetTime = Math.max(0, Math.min(seekRequest.timeSec, audio.duration || targetDsp?.durationSec || seekRequest.timeSec));
    audio.currentTime = targetTime;
    setCurrentTime(targetTime);
    audio.play().then(() => setIsPlaying(true)).catch(() => {});
  }, [seekRequest]);

  // Gather markers for target waveform
  const markers: TimelineMarker[] = [];
  if (activeDeck === 'target') {
    if (targetDsp?.transientCandidates) {
      for (const evt of targetDsp.transientCandidates) {
        markers.push({
          timeSec: evt.timeSec,
          label: `DSP transient (+${evt.strengthDb} dB)`,
          severity: evt.kind === 'discontinuity' ? 'critical' : 'warn',
          source: 'DSP',
        });
      }
    }
    if (report) {
      (Object.keys(report.metrics) as MetricKey[]).forEach((key) => {
        const m = report.metrics[key];
        for (const ts of m.timestamps) {
          markers.push({
            timeSec: ts.timeSec,
            label: `${m.label}: ${ts.label}`,
            severity: ts.severity,
            source: m.label,
          });
        }
      });
    }
  }

  // Draw waveform canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;
    ctx.clearRect(0, 0, w, h);

    const midY = h / 2;
    const totalDur = duration || activeDsp?.durationSec || 1;
    const progressRatio = Math.max(0, Math.min(1, currentTime / totalDur));

    // Center hairline
    ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    const peaks = activeDsp?.waveformPeaks;
    if (peaks && peaks.length > 0) {
      const barWidth = Math.max(1.5, w / peaks.length - 1);
      const step = w / peaks.length;

      for (let i = 0; i < peaks.length; i++) {
        const x = i * step;
        const barRatio = (i + 0.5) / peaks.length;
        const amp = Math.max(0.03, peaks[i]) * (h * 0.42);

        if (barRatio <= progressRatio) {
          ctx.fillStyle = activeDeck === 'reference' ? '#0891B2' : '#2563EB';
        } else {
          ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(100, 116, 139, 0.32)';
        }
        ctx.fillRect(x, midY - amp, barWidth, amp * 2);
      }
    }

    // Anomaly vertical ticks
    for (const mk of markers) {
      const mx = Math.max(2, Math.min(w - 2, (mk.timeSec / totalDur) * w));
      ctx.strokeStyle =
        mk.severity === 'critical'
          ? '#DC2626'
          : mk.severity === 'warn'
            ? '#D97706'
            : '#0891B2';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(mx, 4);
      ctx.lineTo(mx, h - 4);
      ctx.stroke();
    }

    // Playhead cursor
    const px = progressRatio * w;
    ctx.strokeStyle = isDark ? '#F8FAFC' : '#0F172A';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }, [activeDsp, currentTime, duration, isDark, activeDeck, markers.length]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      audio.play().then(() => setIsPlaying(true)).catch(() => {});
    }
  };

  const handleRestart = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = 0;
    setCurrentTime(0);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const audio = audioRef.current;
    if (!canvas || !audio) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const totalDur = audio.duration || activeDsp?.durationSec || 0;
    if (totalDur > 0) {
      audio.currentTime = ratio * totalDur;
      setCurrentTime(audio.currentTime);
    }
  };

  const displayDuration = duration || activeDsp?.durationSec || 0;

  return (
    <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-4">
      <audio
        ref={audioRef}
        src={activeUrl}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onEnded={() => setIsPlaying(false)}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={togglePlay}
            className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors focus-visible:outline-2 focus-visible:outline-blue-600"
            aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>

          <button
            type="button"
            onClick={handleRestart}
            className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            aria-label="Restart playback"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <div className="min-w-0">
            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
              {activeDeck === 'reference' ? referenceName : targetName}
            </div>
            <div className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {formatTimeSec(currentTime)} / {formatTimeSec(displayDuration)}
              {activeDsp ? ` · ${activeDsp.sampleRate / 1000} kHz · ${activeDsp.channels}ch` : ''}
            </div>
          </div>
        </div>

        {referenceUrl ? (
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-md">
            <button
              type="button"
              onClick={() => setActiveDeck('target')}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                activeDeck === 'target'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Target TTS
            </button>
            <button
              type="button"
              onClick={() => setActiveDeck('reference')}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                activeDeck === 'reference'
                  ? 'bg-white dark:bg-slate-900 text-cyan-700 dark:text-cyan-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Reference Voice
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Volume2 className="w-3.5 h-3.5" />
            <span>Target Waveform</span>
          </div>
        )}
      </div>

      <div className="mt-3 relative">
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          className="w-full h-24 block cursor-crosshair rounded bg-slate-50 dark:bg-slate-950/60"
        />
        {markers.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span>Timeline Flags ({markers.length}):</span>
            {markers.slice(0, 8).map((mk, idx) => (
              <button
                key={`${mk.timeSec}-${idx}`}
                type="button"
                onClick={() => {
                  if (!audioRef.current) return;
                  audioRef.current.currentTime = mk.timeSec;
                  setCurrentTime(mk.timeSec);
                  audioRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
                }}
                className={`font-mono underline-offset-2 hover:underline ${
                  mk.severity === 'critical'
                    ? 'text-red-600 dark:text-red-400'
                    : mk.severity === 'warn'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-cyan-700 dark:text-cyan-400'
                }`}
                title={mk.label}
              >
                {formatTimeSec(mk.timeSec)} ({mk.source})
              </button>
            ))}
            {markers.length > 8 && <span>+{markers.length - 8} more</span>}
          </div>
        )}
      </div>
    </div>
  );
};
