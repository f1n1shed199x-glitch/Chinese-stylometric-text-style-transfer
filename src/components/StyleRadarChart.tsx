import React from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BASELINE_KEYS, CHINESE_LITERARY_BASELINE } from '../config/baseline';
import type { BaselineMetricKey, QuantitativeMetrics } from '../types/stylometry';

export interface RadarSeriesInput {
  name: string;
  metrics: QuantitativeMetrics;
}

interface StyleRadarChartProps {
  primary: RadarSeriesInput;
  secondary?: RadarSeriesInput;
  height?: number;
}

interface RadarDatum {
  dimension: string;
  baseline: number;
  primaryScore: number;
  primaryRaw: string;
  secondaryScore?: number;
  secondaryRaw?: string;
}

function zToRadarScore(z: number): number {
  const scaled = 50 + z * 20;
  return Math.round(Math.max(6, Math.min(98, scaled)) * 10) / 10;
}

function computeRadarScores(m: QuantitativeMetrics): Record<string, { score: number; raw: string }> {
  const archaicBlendZ =
    0.65 * (m.zScores.archaicWordPer1k ?? 0) + 0.35 * (m.zScores.fourCharIdiomPer1k ?? 0);

  const punctTensionZ =
    ((m.zScores.dashPer1k ?? 0) +
      (m.zScores.ellipsisPer1k ?? 0) +
      (m.zScores.exclamationPer1k ?? 0) +
      (m.zScores.questionPer1k ?? 0)) /
    4;

  const totalExpressivePunct =
    m.punctuationPer1k.dash +
    m.punctuationPer1k.ellipsis +
    m.punctuationPer1k.exclamation +
    m.punctuationPer1k.question;

  return {
    句长: {
      score: zToRadarScore(m.zScores.sentenceLenMean ?? 0),
      raw: `${m.sentenceLenMean.toFixed(1)} 字/句（分句 ${m.clauseLenMean.toFixed(1)} 字）`,
    },
    节奏波动: {
      score: zToRadarScore(m.zScores.sentenceLenStd ?? 0),
      raw: `标准差 ${m.sentenceLenStd.toFixed(1)} 字`,
    },
    词汇丰富度: {
      score: zToRadarScore(m.zScores.mattr ?? 0),
      raw: `MATTR ${m.mattr.toFixed(3)}`,
    },
    对话占比: {
      score: zToRadarScore(m.zScores.dialogueRatio ?? 0),
      raw: `${(m.dialogueRatio * 100).toFixed(1)}%`,
    },
    文言度: {
      score: zToRadarScore(archaicBlendZ),
      raw: `文言 ${m.archaicWordPer1k.toFixed(1)} · 四字格 ${m.fourCharIdiomPer1k.toFixed(1)} /千字`,
    },
    标点张力: {
      score: zToRadarScore(punctTensionZ),
      raw: `张力标点 ${totalExpressivePunct.toFixed(1)} /千字`,
    },
  };
}

const RADAR_DIMENSIONS = ['句长', '节奏波动', '词汇丰富度', '对话占比', '文言度', '标点张力'] as const;

export const StyleRadarChart: React.FC<StyleRadarChartProps> = ({
  primary,
  secondary,
  height = 310,
}) => {
  const primaryMap = computeRadarScores(primary.metrics);
  const secondaryMap = secondary ? computeRadarScores(secondary.metrics) : null;

  const data: RadarDatum[] = RADAR_DIMENSIONS.map((dim) => ({
    dimension: dim,
    baseline: 50,
    primaryScore: primaryMap[dim].score,
    primaryRaw: primaryMap[dim].raw,
    secondaryScore: secondaryMap ? secondaryMap[dim].score : undefined,
    secondaryRaw: secondaryMap ? secondaryMap[dim].raw : undefined,
  }));

  return (
    <div className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart cx="50%" cy="50%" outerRadius="72%" data={data}>
          <PolarGrid stroke="#E7E5E4" strokeDasharray="3 3" />
          <PolarAngleAxis
            dataKey="dimension"
            tick={{ fill: '#44403C', fontSize: 12, fontWeight: 500 }}
          />
          <PolarRadiusAxis
            angle={30}
            domain={[0, 100]}
            tickCount={5}
            tick={{ fill: '#A8A29E', fontSize: 10 }}
            axisLine={false}
          />
          <Radar
            name="现代汉语基准 (50)"
            dataKey="baseline"
            stroke="#A8A29E"
            strokeDasharray="4 4"
            strokeWidth={1.2}
            fill="none"
          />
          <Radar
            name={primary.name}
            dataKey="primaryScore"
            stroke="#B42318"
            strokeWidth={2}
            fill="#B42318"
            fillOpacity={0.2}
          />
          {secondary && (
            <Radar
              name={secondary.name}
              dataKey="secondaryScore"
              stroke="#1E3A5F"
              strokeWidth={2}
              fill="#1E3A5F"
              fillOpacity={0.16}
            />
          )}
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0].payload as RadarDatum;
              return (
                <div className="bg-white border border-[#E7E5E4] rounded-md px-3.5 py-2.5 shadow-sm text-xs text-[#1C1917] space-y-1.5">
                  <div className="font-semibold text-[#1C1917] border-b border-[#F5F5F4] pb-1">
                    {row.dimension}
                  </div>
                  <div className="flex items-start justify-between gap-4">
                    <span className="text-[#B42318] font-medium">{primary.name}</span>
                    <span className="font-mono tabular-figure font-semibold">
                      {row.primaryScore.toFixed(1)}
                    </span>
                  </div>
                  <div className="text-[#57534E] text-[11px] tabular-figure">{row.primaryRaw}</div>
                  {secondary && row.secondaryScore !== undefined && (
                    <div className="pt-1 border-t border-[#F5F5F4] space-y-0.5">
                      <div className="flex items-start justify-between gap-4">
                        <span className="text-[#1E3A5F] font-medium">{secondary.name}</span>
                        <span className="font-mono tabular-figure font-semibold">
                          {row.secondaryScore.toFixed(1)}
                        </span>
                      </div>
                      <div className="text-[#57534E] text-[11px] tabular-figure">
                        {row.secondaryRaw}
                      </div>
                    </div>
                  )}
                </div>
              );
            }}
          />
          <Legend
            wrapperStyle={{ fontSize: 12, paddingTop: 6 }}
            iconType="plainline"
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
};

interface ZScoreBarChartProps {
  metrics: QuantitativeMetrics;
  height?: number;
}

interface ZScoreDatum {
  key: BaselineMetricKey;
  label: string;
  z: number;
  clampedZ: number;
  rawDisplay: string;
  baselineDisplay: string;
}

function formatRawMetricValue(key: BaselineMetricKey, m: QuantitativeMetrics): string {
  switch (key) {
    case 'sentenceLenMean':
      return `${m.sentenceLenMean.toFixed(1)} 字`;
    case 'sentenceLenStd':
      return `${m.sentenceLenStd.toFixed(1)} 字`;
    case 'clauseLenMean':
      return `${m.clauseLenMean.toFixed(1)} 字`;
    case 'mattr':
      return m.mattr.toFixed(3);
    case 'dialogueRatio':
      return `${(m.dialogueRatio * 100).toFixed(1)}%`;
    case 'monosyllabicWordRatio':
      return `${(m.monosyllabicWordRatio * 100).toFixed(1)}%`;
    case 'fourCharIdiomPer1k':
      return `${m.fourCharIdiomPer1k.toFixed(1)} /千字`;
    case 'archaicWordPer1k':
      return `${m.archaicWordPer1k.toFixed(1)} /千字`;
    case 'dashPer1k':
      return `${m.punctuationPer1k.dash.toFixed(1)} /千字`;
    case 'ellipsisPer1k':
      return `${m.punctuationPer1k.ellipsis.toFixed(1)} /千字`;
    case 'exclamationPer1k':
      return `${m.punctuationPer1k.exclamation.toFixed(1)} /千字`;
    case 'questionPer1k':
      return `${m.punctuationPer1k.question.toFixed(1)} /千字`;
    case 'dePer1k':
      return `${(m.functionWordFreq['的'] ?? 0).toFixed(1)} /千字`;
    case 'lePer1k':
      return `${(m.functionWordFreq['了'] ?? 0).toFixed(1)} /千字`;
  }
}

function formatBaselineDisplay(key: BaselineMetricKey): string {
  const b = CHINESE_LITERARY_BASELINE[key];
  if (key === 'dialogueRatio' || key === 'monosyllabicWordRatio') {
    return `${(b.mean * 100).toFixed(0)}% ± ${(b.std * 100).toFixed(0)}%`;
  }
  if (key === 'mattr') {
    return `${b.mean.toFixed(2)} ± ${b.std.toFixed(2)}`;
  }
  return `${b.mean.toFixed(1)} ± ${b.std.toFixed(1)}`;
}

export const ZScoreBarChart: React.FC<ZScoreBarChartProps> = ({ metrics, height = 410 }) => {
  const maxAbsObserved = Math.max(
    2.5,
    ...BASELINE_KEYS.map((k) => Math.min(4.0, Math.abs(metrics.zScores[k] ?? 0))),
  );
  const domainLimit = Math.ceil(maxAbsObserved * 2) / 2;

  const data: ZScoreDatum[] = BASELINE_KEYS.map((key) => {
    const z = metrics.zScores[key] ?? 0;
    return {
      key,
      label: CHINESE_LITERARY_BASELINE[key].label,
      z,
      clampedZ: Math.max(-domainLimit, Math.min(domainLimit, z)),
      rawDisplay: formatRawMetricValue(key, metrics),
      baselineDisplay: formatBaselineDisplay(key),
    };
  });

  return (
    <div className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 6, right: 24, left: 10, bottom: 6 }}
          barSize={14}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#F0EEEB" horizontal={false} />
          <XAxis
            type="number"
            domain={[-domainLimit, domainLimit]}
            tick={{ fill: '#78716C', fontSize: 11 }}
            tickFormatter={(v: number) => (v > 0 ? `+${v}σ` : `${v}σ`)}
            stroke="#E7E5E4"
          />
          <YAxis
            type="category"
            dataKey="label"
            width={118}
            tick={{ fill: '#44403C', fontSize: 11.5 }}
            axisLine={false}
            tickLine={false}
          />
          <ReferenceLine x={0} stroke="#A8A29E" strokeWidth={1.2} />
          <ReferenceLine x={1.2} stroke="#B42318" strokeOpacity={0.35} strokeDasharray="3 3" />
          <ReferenceLine x={-1.2} stroke="#1E3A5F" strokeOpacity={0.35} strokeDasharray="3 3" />
          <Tooltip
            cursor={{ fill: '#FAF8F5' }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const item = payload[0].payload as ZScoreDatum;
              const isSignificant = Math.abs(item.z) >= 1.2;
              return (
                <div className="bg-white border border-[#E7E5E4] rounded-md px-3.5 py-2.5 shadow-sm text-xs text-[#1C1917] space-y-1">
                  <div className="font-semibold flex items-center justify-between gap-4">
                    <span>{item.label}</span>
                    <span
                      className={`font-mono tabular-figure font-semibold ${
                        item.z >= 0 ? 'text-[#B42318]' : 'text-[#1E3A5F]'
                      }`}
                    >
                      {item.z >= 0 ? '+' : ''}
                      {item.z.toFixed(2)}σ
                    </span>
                  </div>
                  <div className="text-[#57534E] tabular-figure">
                    当前实测：{item.rawDisplay}
                  </div>
                  <div className="text-[#78716C] text-[11px] tabular-figure">
                    现代汉语基准：{item.baselineDisplay}
                  </div>
                  {isSignificant && (
                    <div className="text-[11px] pt-0.5 font-medium text-[#B42318]">
                      显著偏离（|Z| ≥ 1.2），将在第 3 阶段自动转译为仿写硬约束
                    </div>
                  )}
                </div>
              );
            }}
          />
          <Bar dataKey="clampedZ" radius={[2, 2, 2, 2]}>
            {data.map((entry) => {
              const isStrong = Math.abs(entry.z) >= 1.2;
              const fill =
                entry.z >= 0
                  ? isStrong
                    ? '#B42318'
                    : '#D97C73'
                  : isStrong
                    ? '#1E3A5F'
                    : '#6D85A3';
              return <Cell key={entry.key} fill={fill} />;
            })}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};
