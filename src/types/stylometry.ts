export type SceneType = 'narration' | 'dialogue' | 'scenery' | 'psychology' | 'action';

export type StyleIntensity = 'light' | 'standard' | 'deep';

export type BaselineMetricKey =
  | 'sentenceLenMean'
  | 'sentenceLenStd'
  | 'clauseLenMean'
  | 'mattr'
  | 'dialogueRatio'
  | 'monosyllabicWordRatio'
  | 'fourCharIdiomPer1k'
  | 'archaicWordPer1k'
  | 'dashPer1k'
  | 'ellipsisPer1k'
  | 'exclamationPer1k'
  | 'questionPer1k'
  | 'dePer1k'
  | 'lePer1k';

export interface PunctuationDensity {
  comma: number;
  period: number;
  dash: number;
  ellipsis: number;
  exclamation: number;
  question: number;
  semicolon: number;
  colon: number;
}

export interface QuantitativeMetrics {
  totalChars: number;
  sentenceCount: number;
  sentenceLenMean: number;
  sentenceLenStd: number;
  clauseLenMean: number;
  mattr: number;
  dialogueRatio: number;
  monosyllabicWordRatio: number;
  fourCharIdiomPer1k: number;
  archaicWordPer1k: number;
  punctuationPer1k: PunctuationDensity;
  functionWordFreq: Record<string, number>;
  zScores: Record<BaselineMetricKey, number>;
}

export interface QualitativeRules {
  narrativeVoice: string;
  rhythmAndSyntax: string[];
  imageryAndSensory: string[];
  lexiconStyle: string[];
  dialogueStyle: string[];
  antiPatterns: string[];
  styleSummary: string;
}

export interface SceneExemplar {
  id: string;
  sceneType: SceneType;
  text: string;
  whyRepresentative: string;
  keywords: string[];
}

export interface StyleProfile {
  id: string;
  name: string;
  authorHint?: string;
  createdAt: string;
  updatedAt: string;
  sourceDocNames: string[];
  quantitative: QuantitativeMetrics;
  qualitative: QualitativeRules;
  exemplars: SceneExemplar[];
}

export interface MetricGap {
  key: BaselineMetricKey;
  label: string;
  targetValue: number;
  actualValue: number;
  deviationPct: number;
  status: 'ok' | 'warn' | 'fail';
}

export interface CritiqueReport {
  round: number;
  beforeDelta: number;
  afterDelta: number;
  deltaImprovementPct: number;
  semanticFidelityScore: number;
  fluencyScore: number;
  metricGaps: MetricGap[];
  violatedAntiPatterns: string[];
  actionableFeedback: string[];
  passed: boolean;
}
