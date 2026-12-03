import type { SceneExemplar, SceneType } from '../types/stylometry';

const PSYCHOLOGY_CUES = [
  '想',
  '觉得',
  '心中',
  '心里',
  '意识到',
  '仿佛',
  '似乎',
  '暗想',
  '恍惚',
  '怀疑',
  '焦虑',
  '思忖',
  '念头',
  '内心',
  '心头',
  '琢磨',
  '纳闷',
  '回忆',
  '后悔',
  '隐隐',
  '不安',
  '犹豫',
  '盘算',
];

const SCENERY_CUES = [
  '风',
  '雨',
  '雪',
  '雾',
  '云',
  '阳光',
  '月光',
  '黄昏',
  '暮色',
  '夕阳',
  '晨雾',
  '山',
  '河',
  '江',
  '湖',
  '树',
  '林',
  '花',
  '天空',
  '夜空',
  '灯光',
  '影子',
  '苍茫',
  '昏黄',
  '青石',
  '冷风',
  '微光',
  '落叶',
  '街道',
  '远方',
];

const ACTION_CUES = [
  '冲',
  '跑',
  '推',
  '抓',
  '拔',
  '跳',
  '撞',
  '挥',
  '扑',
  '摔',
  '躲',
  '追',
  '踢',
  '举起',
  '猛地',
  '一把',
  '飞快',
  '转身',
  '纵身',
  '闪进',
  '甩开',
  '按住',
  '疾步',
];

function countCueHits(text: string, cues: string[]): number {
  let total = 0;
  for (const cue of cues) {
    let idx = text.indexOf(cue);
    while (idx !== -1) {
      total++;
      idx = text.indexOf(cue, idx + cue.length);
    }
  }
  return total;
}

/**
 * Estimate the dominant literary scene type from source text features.
 */
export function detectSceneType(sourceText: string): SceneType {
  const clean = sourceText.replace(/\s+/g, '');
  if (!clean) return 'narration';

  const normalizedQuotes = clean.replace(/"([^"]+)"/g, '“$1”');
  const quoteMatches = normalizedQuotes.match(/“[^”]*”|「[^」]*」/g) ?? [];
  const quoteChars = quoteMatches.reduce((sum, seg) => sum + seg.length, 0);
  const dialogueRatio = quoteChars / clean.length;

  if (dialogueRatio >= 0.35) {
    return 'dialogue';
  }

  const scale = Math.max(1, clean.length / 200);
  const psychScore = countCueHits(clean, PSYCHOLOGY_CUES) / scale;
  const sceneryScore = countCueHits(clean, SCENERY_CUES) / scale;
  const actionScore = countCueHits(clean, ACTION_CUES) / scale;

  const candidates: Array<{ type: SceneType; score: number; threshold: number }> = [
    { type: 'psychology', score: psychScore, threshold: 1.6 },
    { type: 'scenery', score: sceneryScore, threshold: 2.2 },
    { type: 'action', score: actionScore, threshold: 2.0 },
  ];
  const ranked = candidates.sort((a, b) => b.score - a.score);

  if (ranked[0].score >= ranked[0].threshold) {
    return ranked[0].type;
  }

  return 'narration';
}

function extractChineseBigrams(text: string): Set<string> {
  const hanzi = text.replace(/[^\u4e00-\u9fff]/g, '');
  const set = new Set<string>();
  for (let i = 0; i < hanzi.length - 1; i++) {
    set.add(hanzi.slice(i, i + 2));
  }
  return set;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of smaller) {
    if (larger.has(item)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Pure frontend lightweight exemplar retrieval using scene detection,
 * Chinese character bigram Jaccard overlap, keyword hits, and scene bonus (+0.5).
 */
export function retrieveExemplars(
  sourceText: string,
  exemplars: SceneExemplar[],
  topK = 3,
): { detectedScene: SceneType; selected: SceneExemplar[] } {
  const detectedScene = detectSceneType(sourceText);

  if (!exemplars || exemplars.length === 0) {
    return { detectedScene, selected: [] };
  }

  const sourceBigrams = extractChineseBigrams(sourceText);
  const normalizedSource = sourceText.replace(/\s+/g, '');

  const scored = exemplars.map((ex, idx) => {
    const exBigrams = extractChineseBigrams(`${ex.text} ${ex.keywords.join('')}`);
    const bigramScore = jaccardSimilarity(sourceBigrams, exBigrams);

    let keywordHits = 0;
    const kwList = ex.keywords ?? [];
    for (const kw of kwList) {
      const cleanKw = kw.trim();
      if (!cleanKw) continue;
      if (normalizedSource.includes(cleanKw)) {
        keywordHits += 1;
      } else if (cleanKw.length >= 2) {
        const kwBigrams = extractChineseBigrams(cleanKw);
        for (const bg of kwBigrams) {
          if (sourceBigrams.has(bg)) {
            keywordHits += 0.35;
            break;
          }
        }
      }
    }
    const keywordScore = kwList.length > 0 ? Math.min(1, keywordHits / kwList.length) : 0;
    const sceneBonus = ex.sceneType === detectedScene ? 0.5 : 0;

    // Slight tie-breaker preferring richer excerpts (~280-420 chars)
    const len = ex.text.replace(/\s+/g, '').length;
    const lengthQuality = len >= 180 && len <= 500 ? 0.04 : 0;

    return {
      exemplar: ex,
      score: bigramScore * 1.4 + keywordScore * 0.6 + sceneBonus + lengthQuality,
      idx,
    };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  return {
    detectedScene,
    selected: scored.slice(0, Math.min(topK, scored.length)).map((item) => item.exemplar),
  };
}
