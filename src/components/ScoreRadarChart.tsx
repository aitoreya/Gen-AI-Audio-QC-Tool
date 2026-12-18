import React from 'react';
import type { MetricKey, MetricResult } from '../types/qc';

interface ScoreRadarChartProps {
  metrics: Record<MetricKey, MetricResult>;
  isDark: boolean;
}

const SHORT_LABELS: Record<MetricKey, string> = {
  emotionalAccuracy: 'Emotion',
  nonVerbalsAccuracy: 'Non-verbals',
  prosodyAccuracy: 'Prosody',
  pronunciationAccuracy: 'Pronunciation',
  audioGenerationAccuracy: 'Word Match',
  speakerSimilarity: 'Speaker Sim',
  accentCheck: 'Accent',
  backgroundNoise: 'Noise Floor',
  speechSignalQuality: 'Signal Qual',
  clicksAndPops: 'Clicks/Pops',
};

const ORDER: MetricKey[] = [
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

export const ScoreRadarChart: React.FC<ScoreRadarChartProps> = ({ metrics, isDark }) => {
  const size = 320;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 104;
  const rings = [1, 2, 3, 4, 5];
  const n = ORDER.length;

  const pointAt = (index: number, score: number) => {
    const angle = (Math.PI * 2 * index) / n - Math.PI / 2;
    const r = (Math.max(0, Math.min(5, score)) / 5) * radius;
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  };

  const polygonPoints = ORDER.map((key, idx) => {
    const score = metrics[key]?.score ?? 0;
    const p = pointAt(idx, score);
    return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }).join(' ');

  return (
    <div className="flex flex-col items-center justify-center">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="w-full max-w-[320px] h-auto select-none"
        role="img"
        aria-label="10-dimension TTS Quality Control radar chart"
      >
        {/* Concentric calibration polygons */}
        {rings.map((ring) => {
          const pts = ORDER.map((_, idx) => {
            const p = pointAt(idx, ring);
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          }).join(' ');
          return (
            <polygon
              key={ring}
              points={pts}
              fill="none"
              stroke={isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.09)'}
              strokeWidth={1}
            />
          );
        })}

        {/* Radial axes */}
        {ORDER.map((key, idx) => {
          const edge = pointAt(idx, 5);
          const labelPos = pointAt(idx, 6.05);
          const metric = metrics[key];
          const isSkipped = metric?.score === null;
          return (
            <g key={key}>
              <line
                x1={cx}
                y1={cy}
                x2={edge.x}
                y2={edge.y}
                stroke={isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.09)'}
                strokeWidth={1}
              />
              <text
                x={labelPos.x}
                y={labelPos.y}
                textAnchor="middle"
                dominantBaseline="middle"
                className="font-mono text-[9.5px]"
                fill={
                  isSkipped
                    ? isDark
                      ? '#64748B'
                      : '#94A3B8'
                    : isDark
                      ? '#CBD5E1'
                      : '#334155'
                }
              >
                {SHORT_LABELS[key]}
              </text>
            </g>
          );
        })}

        {/* Score polygon */}
        <polygon
          points={polygonPoints}
          fill={isDark ? 'rgba(6, 182, 212, 0.18)' : 'rgba(37, 99, 235, 0.14)'}
          stroke={isDark ? '#06B6D4' : '#2563EB'}
          strokeWidth={2}
        />

        {/* Vertex dots */}
        {ORDER.map((key, idx) => {
          const score = metrics[key]?.score;
          if (score === null || score === undefined) return null;
          const p = pointAt(idx, score);
          return (
            <circle
              key={`pt-${key}`}
              cx={p.x}
              cy={p.y}
              r={3.2}
              fill={
                score >= 4.0
                  ? '#16A34A'
                  : score >= 2.5
                    ? '#D97706'
                    : '#DC2626'
              }
              stroke={isDark ? '#0F172A' : '#FFFFFF'}
              strokeWidth={1.2}
            />
          );
        })}
      </svg>
    </div>
  );
};
