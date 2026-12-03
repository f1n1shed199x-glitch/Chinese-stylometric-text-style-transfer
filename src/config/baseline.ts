import type { BaselineMetricKey } from '../types/stylometry';

export interface BaselineEntry {
  mean: number;
  std: number;
  label: string;
  unit?: string;
}

export const CHINESE_LITERARY_BASELINE: Record<BaselineMetricKey, BaselineEntry> = {
  sentenceLenMean: { mean: 24.0, std: 7.5, label: '整句平均字数', unit: '字' },
  sentenceLenStd: { mean: 14.0, std: 5.0, label: '句长波动方差', unit: '字' },
  clauseLenMean: { mean: 9.5, std: 2.5, label: '意合分句长度', unit: '字' },
  mattr: { mean: 0.72, std: 0.06, label: '词汇丰富度(MATTR)' },
  dialogueRatio: { mean: 0.25, std: 0.15, label: '对话篇幅占比', unit: '%' },
  monosyllabicWordRatio: { mean: 0.42, std: 0.08, label: '单音节词比例', unit: '%' },
  fourCharIdiomPer1k: { mean: 5.5, std: 3.5, label: '四字格密度(千字)', unit: '次/千字' },
  archaicWordPer1k: { mean: 8.0, std: 7.0, label: '文言成分密度(千字)', unit: '次/千字' },
  dashPer1k: { mean: 1.2, std: 1.5, label: '破折号密度(千字)', unit: '次/千字' },
  ellipsisPer1k: { mean: 2.0, std: 2.0, label: '省略号密度(千字)', unit: '次/千字' },
  exclamationPer1k: { mean: 3.5, std: 3.0, label: '感叹号密度(千字)', unit: '次/千字' },
  questionPer1k: { mean: 3.0, std: 2.5, label: '问号密度(千字)', unit: '次/千字' },
  dePer1k: { mean: 38.0, std: 12.0, label: '“的”字密度(千字)', unit: '次/千字' },
  lePer1k: { mean: 20.0, std: 8.0, label: '“了”字密度(千字)', unit: '次/千字' },
};

export const BASELINE_KEYS = Object.keys(CHINESE_LITERARY_BASELINE) as BaselineMetricKey[];

export const FUNCTION_WORD_GROUPS = {
  structuralParticles: ['的', '地', '得', '着', '了', '过'] as const,
  conjunctionsAndAdverbs: [
    '然而',
    '却',
    '但',
    '但是',
    '不过',
    '况且',
    '并且',
    '于是',
    '便',
    '就',
    '才',
    '竟',
    '竟然',
    '倒',
    '反而',
    '似乎',
    '仿佛',
    '好像',
    '宛如',
  ] as const,
  modalParticles: ['吗', '呢', '吧', '罢', '啊', '呀', '么', '罢了'] as const,
};

export const CORE_FUNCTION_WORDS: string[] = [
  ...FUNCTION_WORD_GROUPS.structuralParticles,
  ...FUNCTION_WORD_GROUPS.conjunctionsAndAdverbs,
  ...FUNCTION_WORD_GROUPS.modalParticles,
];

export const ARCHAIC_FEATURE_WORDS: string[] = [
  '之',
  '乎',
  '者',
  '也',
  '然',
  '遂',
  '亦',
  '岂',
  '莫非',
  '颇',
  '甚',
  '极',
  '曰',
  '道',
  '言',
  '未尝',
  '何尝',
  '颇为',
];
