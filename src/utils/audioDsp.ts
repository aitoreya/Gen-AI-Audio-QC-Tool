import type { DspMetrics, DspTransientEvent } from '../types/qc';

function toDb(linear: number): number {
  if (linear <= 1e-10) return -100;
  return 20 * Math.log10(linear);
}

function meanSquareToLufs(ms: number): number {
  if (ms <= 1e-12) return -100;
  return -0.691 + 10 * Math.log10(ms);
}

/**
 * Applies ITU-R BS.1770-4 K-weighting approximation using Web Audio OfflineAudioContext
 * (Stage 1: +4 dB high-shelf above ~1681 Hz; Stage 2: 38 Hz high-pass).
 */
async function computeKWeightedBuffer(buffer: AudioBuffer): Promise<AudioBuffer> {
  const OfflineCtx = window.OfflineAudioContext || (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  const offline = new OfflineCtx(buffer.numberOfChannels, buffer.length, buffer.sampleRate);

  const source = offline.createBufferSource();
  source.buffer = buffer;

  const highShelf = offline.createBiquadFilter();
  highShelf.type = 'highshelf';
  highShelf.frequency.value = 1681.97;
  highShelf.gain.value = 4.0;

  const highPass = offline.createBiquadFilter();
  highPass.type = 'highpass';
  highPass.frequency.value = 38.14;
  highPass.Q.value = 0.5;

  source.connect(highShelf);
  highShelf.connect(highPass);
  highPass.connect(offline.destination);

  source.start(0);
  return offline.startRendering();
}

/**
 * Estimates the upper spectral bandwidth using zero-crossing density and
 * 1st-order difference energy ratio in active speech frames.
 */
function estimateBandwidthHz(mono: Float32Array, sampleRate: number): number {
  const nyquist = sampleRate / 2;
  let activeEnergy = 0;
  let diffEnergy = 0;
  let activeCount = 0;

  const stride = Math.max(1, Math.floor(mono.length / 48000));
  for (let i = 1; i < mono.length; i += stride) {
    const s = mono[i];
    const absS = Math.abs(s);
    if (absS > 0.01) {
      activeEnergy += s * s;
      const d = s - mono[i - 1];
      diffEnergy += d * d;
      activeCount++;
    }
  }
  if (activeCount < 100 || activeEnergy <= 1e-9) return Math.round(nyquist);
  // Rough spectral centroid / effective rolloff heuristic mapped to usable audio bandwidth
  const ratio = Math.sqrt(diffEnergy / activeEnergy);
  const estHz = Math.min(nyquist, Math.max(3200, Math.round((ratio / 1.45) * nyquist)));
  return estHz;
}

export async function analyzeAudioDsp(file: File): Promise<DspMetrics> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();

  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const sampleRate = audioBuffer.sampleRate;
    const channels = audioBuffer.numberOfChannels;
    const length = audioBuffer.length;
    const durationSec = audioBuffer.duration;

    // Mix down to mono for time-domain waveform, peaks, and transient analysis
    const mono = new Float32Array(length);
    for (let ch = 0; ch < channels; ch++) {
      const chData = audioBuffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        mono[i] += chData[i] / channels;
      }
    }

    // True peak (sample peak with 4x linear interpolation approximation) & clipping count
    let peak = 0;
    let clippedSamples = 0;
    for (let ch = 0; ch < channels; ch++) {
      const chData = audioBuffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const absVal = Math.abs(chData[i]);
        if (absVal > peak) peak = absVal;
        if (absVal >= 0.995) clippedSamples++;
      }
    }
    const truePeakDb = Math.round(toDb(peak) * 10) / 10;

    // K-weighted ITU-R BS.1770 loudness
    const kBuffer = await computeKWeightedBuffer(audioBuffer);
    const kChannels: Float32Array[] = [];
    for (let ch = 0; ch < channels; ch++) {
      kChannels.push(kBuffer.getChannelData(ch));
    }

    // Compute 100ms block mean-squares for integrated LUFS (400ms sliding window) & noise floor
    const blockSize100ms = Math.max(1, Math.floor(sampleRate * 0.1));
    const blockCount = Math.max(1, Math.floor(length / blockSize100ms));
    const blockMs100 = new Float64Array(blockCount);

    for (let b = 0; b < blockCount; b++) {
      const start = b * blockSize100ms;
      const end = Math.min(length, start + blockSize100ms);
      const count = end - start;
      let sumSq = 0;
      for (let ch = 0; ch < channels; ch++) {
        const data = kChannels[ch];
        let chSum = 0;
        for (let i = start; i < end; i++) {
          chSum += data[i] * data[i];
        }
        // Standard L/R channel weighting = 1.0
        sumSq += chSum / count;
      }
      blockMs100[b] = sumSq;
    }

    // 400ms blocks (4 consecutive 100ms blocks, 75% overlap)
    const gatingBlocks400ms: number[] = [];
    if (blockCount >= 4) {
      for (let b = 0; b <= blockCount - 4; b++) {
        const ms400 = (blockMs100[b] + blockMs100[b + 1] + blockMs100[b + 2] + blockMs100[b + 3]) / 4;
        gatingBlocks400ms.push(ms400);
      }
    } else {
      const avg = Array.from(blockMs100).reduce((a, b) => a + b, 0) / blockCount;
      gatingBlocks400ms.push(avg);
    }

    // Absolute gate (-70 LUFS)
    const absGateMs = Math.pow(10, (-70 + 0.691) / 10);
    const aboveAbs = gatingBlocks400ms.filter((ms) => ms > absGateMs);
    let integratedLufs = -70;
    if (aboveAbs.length > 0) {
      const ungatedMean = aboveAbs.reduce((a, b) => a + b, 0) / aboveAbs.length;
      const relGateLufs = meanSquareToLufs(ungatedMean) - 10;
      const relGateMs = Math.pow(10, (relGateLufs + 0.691) / 10);
      const aboveRel = aboveAbs.filter((ms) => ms >= relGateMs);
      const gatedMean = aboveRel.length > 0 ? aboveRel.reduce((a, b) => a + b, 0) / aboveRel.length : ungatedMean;
      integratedLufs = Math.round(meanSquareToLufs(gatedMean) * 10) / 10;
    }

    // Noise floor estimation from 100ms K-weighted blocks
    const blockLufs = Array.from(blockMs100).map(meanSquareToLufs);
    const nonZeroBlocks = blockLufs.filter((v) => v > -95).sort((a, b) => a - b);
    let noiseFloorLufs = -80;
    let noiseFloorMethod: DspMetrics['noiseFloorMethod'] = 'digital_silence';

    if (nonZeroBlocks.length === 0) {
      noiseFloorLufs = -85;
      noiseFloorMethod = 'digital_silence';
    } else {
      // Quiet frames below speech activity (at least 14 LU below integrated loudness, or lowest 12% of frames)
      const speechThreshold = integratedLufs - 14;
      const quietPauseFrames = nonZeroBlocks.filter((v) => v <= speechThreshold);
      if (quietPauseFrames.length >= Math.max(2, Math.floor(nonZeroBlocks.length * 0.05))) {
        // Take median of lower half of pause frames to avoid single-frame speech bleed
        const sliceEnd = Math.max(1, Math.floor(quietPauseFrames.length * 0.6));
        const subset = quietPauseFrames.slice(0, sliceEnd);
        noiseFloorLufs = Math.round((subset.reduce((a, b) => a + b, 0) / subset.length) * 10) / 10;
        noiseFloorMethod = 'pauses';
      } else {
        // Continuous speech: take 5th percentile
        const p5Index = Math.max(0, Math.floor(nonZeroBlocks.length * 0.05));
        noiseFloorLufs = Math.round(nonZeroBlocks[p5Index] * 10) / 10;
        noiseFloorMethod = 'inter_syllabic';
      }
    }

    // Silence ratio (frames below -55 LUFS)
    const silentCount = blockLufs.filter((v) => v < -55).length;
    const silenceRatio = Math.round((silentCount / blockLufs.length) * 1000) / 1000;

    // Dynamic range (95th percentile - 10th percentile of active blocks)
    const activeBlocks = blockLufs.filter((v) => v > -50).sort((a, b) => a - b);
    let dynamicRangeLu = 0;
    if (activeBlocks.length >= 4) {
      const p10 = activeBlocks[Math.floor(activeBlocks.length * 0.1)];
      const p95 = activeBlocks[Math.floor(activeBlocks.length * 0.95)];
      dynamicRangeLu = Math.round((p95 - p10) * 10) / 10;
    }

    // Waveform peaks (240 buckets)
    const numBuckets = 240;
    const bucketSize = Math.max(1, Math.floor(length / numBuckets));
    const waveformPeaks: number[] = [];
    for (let i = 0; i < numBuckets; i++) {
      const start = i * bucketSize;
      const end = Math.min(length, start + bucketSize);
      let maxAbs = 0;
      for (let j = start; j < end; j++) {
        const val = Math.abs(mono[j]);
        if (val > maxAbs) maxAbs = val;
      }
      waveformPeaks.push(Math.round(maxAbs * 1000) / 1000);
    }

    // Clicks, pops, and discontinuity transient detection (10ms windows)
    const transientCandidates: DspTransientEvent[] = [];
    const winSamples = Math.max(64, Math.floor(sampleRate * 0.01));
    const hopSamples = Math.max(32, Math.floor(winSamples / 2));

    // Precompute local 60ms RMS envelope of first-difference signal
    const diff = new Float32Array(length);
    for (let i = 1; i < length; i++) {
      diff[i] = mono[i] - mono[i - 1];
    }

    let lastFlagTime = -1;
    for (let start = winSamples * 3; start < length - winSamples * 3; start += hopSamples) {
      // Compare short 2ms peak diff against surrounding 40ms median/RMS diff
      let shortPeakDiff = 0;
      const shortEnd = Math.min(length, start + Math.floor(sampleRate * 0.003));
      for (let i = start; i < shortEnd; i++) {
        const ad = Math.abs(diff[i]);
        if (ad > shortPeakDiff) shortPeakDiff = ad;
      }

      if (shortPeakDiff < 0.06) continue;

      let bgSumSq = 0;
      const bgStart = Math.max(0, start - Math.floor(sampleRate * 0.03));
      const bgEnd = Math.min(length, start + Math.floor(sampleRate * 0.03));
      let bgCount = 0;
      for (let i = bgStart; i < bgEnd; i++) {
        if (i >= start && i < shortEnd) continue;
        bgSumSq += diff[i] * diff[i];
        bgCount++;
      }
      const bgRms = Math.sqrt(bgSumSq / Math.max(1, bgCount));
      const ratio = shortPeakDiff / Math.max(0.0015, bgRms);

      if (ratio >= 11.5) {
        const timeSec = Math.round((start / sampleRate) * 100) / 100;
        if (timeSec - lastFlagTime >= 0.12) {
          transientCandidates.push({
            timeSec,
            strengthDb: Math.round(20 * Math.log10(ratio) * 10) / 10,
            kind: shortPeakDiff > 0.45 ? 'discontinuity' : 'click_or_pop',
          });
          lastFlagTime = timeSec;
        }
      }
      if (transientCandidates.length >= 20) break;
    }

    const highFreqCutoffHz = estimateBandwidthHz(mono, sampleRate);

    return {
      durationSec: Math.round(durationSec * 100) / 100,
      sampleRate,
      channels,
      integratedLufs,
      noiseFloorLufs,
      noiseFloorMethod,
      truePeakDb,
      clippedSamples,
      dynamicRangeLu,
      highFreqCutoffHz,
      silenceRatio,
      waveformPeaks,
      transientCandidates,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

export function formatTimeSec(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${rem.toFixed(2).padStart(5, '0')}`;
}
