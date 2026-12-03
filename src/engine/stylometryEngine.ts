import {
  ARCHAIC_FEATURE_WORDS,
  BASELINE_KEYS,
  CHINESE_LITERARY_BASELINE,
  CORE_FUNCTION_WORDS,
} from '../config/baseline';
import type {
  BaselineMetricKey,
  PunctuationDensity,
  QuantitativeMetrics,
} from '../types/stylometry';

const HANZI_REGEX = /[\u4e00-\u9fff]/;
const NON_HANZI_REGEX = /[^\u4e00-\u9fff]/g;

let cachedSegmenter: Intl.Segmenter | null = null;

function getZhSegmenter(): Intl.Segmenter | null {
  if (cachedSegmenter) return cachedSegmenter;
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    cachedSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
    return cachedSegmenter;
  }
  return null;
}

/**
 * Segment Chinese text into valid CJK word tokens using native Intl.Segmenter.
 */
function segmentChineseWords(text: string): string[] {
  const segmenter = getZhSegmenter();
  const words: string[] = [];

  if (segmenter) {
    for (const part of segmenter.segment(text)) {
      if (part.isWordLike && HANZI_REGEX.test(part.segment)) {
        const cleaned = part.segment.trim();
        if (cleaned) words.push(cleaned);
      }
    }
    return words;
  }

  // Fallback for environments lacking Intl.Segmenter
  const matches = text.match(/[\u4e00-\u9fff]/g);
  return matches ?? [];
}

/**
 * Normalize punctuation, remove isolated page numbers / chapter headings,
 * and assemble complete paragraphs into 900~1300-char chunks.
 */
export function cleanAndChunkText(rawText: string): {
  cleanedText: string;
  chunks: string[];
} {
  if (!rawText || !rawText.trim()) {
    return { cleanedText: '', chunks: [] };
  }

  // 1. Normalize line breaks & punctuation
  let normalized = rawText
    .replace(/\r\n?/g, '\n')
    .replace(/\u3000+/g, ' ')
    // Normalize dashes: --, ---, ——, ── -> ——
    .replace(/(?:--|—{2,}|─{2,})/g, '——')
    // Normalize ellipses: ..., 。。。, …, …… -> ……
    .replace(/(?:\.{3,}|。{3,}|…+)/g, '……');

  // Convert paired ASCII double quotes on the same line to Chinese smart quotes
  normalized = normalized.replace(/"([^"\n]{1,400})"/g, '“$1”');

  // 2. Filter isolated page numbers and standalone chapter headers
  const pageNumberLineRe =
    /^[\s\-—–·•\[\]()（）【】]*\d{1,5}[\s\-—–·•\[\]()（）【】]*$|^第\s*\d+\s*页$/i;
  const chapterHeadingRe =
    /^(?:第\s*[零一二三四五六七八九十百千万两\d]+\s*[章节回卷部篇集幕](?:[\s：:·—\-.、].*)?|Chapter\s+\d+(?:[\s：:·—\-.].*)?|卷[零一二三四五六七八九十百\d]+(?:[\s：:].*)?|引子|序章|楔子|尾声|终章|后记|番外(?:[\s：:].*)?)$/i;

  const rawLines = normalized.split('\n');
  const paragraphs: string[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (pageNumberLineRe.test(trimmed)) continue;
    if (trimmed.length <= 36 && chapterHeadingRe.test(trimmed)) continue;
    paragraphs.push(trimmed);
  }

  const cleanedText = paragraphs.join('\n\n');
  if (!cleanedText) {
    return { cleanedText: '', chunks: [] };
  }

  // 3. Assemble paragraphs into 900~1300 character chunks
  const MIN_CHUNK = 900;
  const MAX_CHUNK = 1300;
  const chunks: string[] = [];
  let buffer: string[] = [];
  let bufferLen = 0;

  const flushBuffer = () => {
    if (buffer.length > 0) {
      chunks.push(buffer.join('\n\n'));
      buffer = [];
      bufferLen = 0;
    }
  };

  for (const para of paragraphs) {
    const paraLen = para.replace(/\s+/g, '').length;

    // Handle unusually long single paragraph by splitting on sentence boundaries
    if (paraLen > MAX_CHUNK) {
      flushBuffer();
      const subParts = splitOversizedParagraph(para, 1050);
      for (const sub of subParts) {
        chunks.push(sub);
      }
      continue;
    }

    if (bufferLen === 0) {
      buffer.push(para);
      bufferLen = paraLen;
      if (bufferLen >= MIN_CHUNK) {
        flushBuffer();
      }
      continue;
    }

    if (bufferLen + paraLen <= MAX_CHUNK) {
      buffer.push(para);
      bufferLen += paraLen;
      if (bufferLen >= MIN_CHUNK) {
        flushBuffer();
      }
    } else {
      // Adding para exceeds MAX_CHUNK
      if (bufferLen >= 650) {
        flushBuffer();
        buffer.push(para);
        bufferLen = paraLen;
        if (bufferLen >= MIN_CHUNK) {
          flushBuffer();
        }
      } else {
        // Buffer is still short; append and flush to keep chunk close to target
        buffer.push(para);
        flushBuffer();
      }
    }
  }

  flushBuffer();

  // Merge a very tiny trailing chunk into the previous chunk when reasonable
  if (chunks.length >= 2) {
    const last = chunks[chunks.length - 1];
    const prev = chunks[chunks.length - 2];
    const lastLen = last.replace(/\s+/g, '').length;
    const prevLen = prev.replace(/\s+/g, '').length;
    if (lastLen < 350 && prevLen + lastLen <= 1550) {
      chunks[chunks.length - 2] = `${prev}\n\n${last}`;
      chunks.pop();
    }
  }

  return { cleanedText, chunks };
}

function splitOversizedParagraph(para: string, targetLen: number): string[] {
  const sentences = para.match(/[^。！？]+[。！？]+["”」』]?|[^。！？]+$/g) ?? [para];
  const result: string[] = [];
  let current = '';

  for (const s of sentences) {
    if (current.length > 0 && current.length + s.length > targetLen + 200) {
      result.push(current.trim());
      current = s;
    } else {
      current += s;
    }
  }
  if (current.trim()) {
    result.push(current.trim());
  }
  return result;
}

function roundTo(val: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}

function createEmptyMetrics(): QuantitativeMetrics {
  const functionWordFreq: Record<string, number> = {};
  for (const w of CORE_FUNCTION_WORDS) {
    functionWordFreq[w] = 0;
  }

  const zScores = {} as Record<BaselineMetricKey, number>;
  for (const k of BASELINE_KEYS) {
    zScores[k] = 0;
  }

  return {
    totalChars: 0,
    sentenceCount: 0,
    sentenceLenMean: 0,
    sentenceLenStd: 0,
    clauseLenMean: 0,
    mattr: 0,
    dialogueRatio: 0,
    monosyllabicWordRatio: 0,
    fourCharIdiomPer1k: 0,
    archaicWordPer1k: 0,
    punctuationPer1k: {
      comma: 0,
      period: 0,
      dash: 0,
      ellipsis: 0,
      exclamation: 0,
      question: 0,
      semicolon: 0,
      colon: 0,
    },
    functionWordFreq,
    zScores,
  };
}

/**
 * Compute MATTR (Moving-Average Type-Token Ratio) with window size W = 100.
 * Falls back to standard TTR when total words <= W.
 */
function computeMattr(words: string[], windowSize = 100): number {
  const n = words.length;
  if (n === 0) return 0;
  if (n <= windowSize) {
    return new Set(words).size / n;
  }

  const freq = new Map<string, number>();
  let distinct = 0;

  for (let i = 0; i < windowSize; i++) {
    const w = words[i];
    const prev = freq.get(w) ?? 0;
    if (prev === 0) distinct++;
    freq.set(w, prev + 1);
  }

  let sumTtr = distinct / windowSize;
  const windowCount = n - windowSize + 1;

  for (let i = windowSize; i < n; i++) {
    const outWord = words[i - windowSize];
    const outCount = (freq.get(outWord) ?? 1) - 1;
    if (outCount <= 0) {
      freq.delete(outWord);
      distinct--;
    } else {
      freq.set(outWord, outCount);
    }

    const inWord = words[i];
    const inCount = freq.get(inWord) ?? 0;
    if (inCount === 0) distinct++;
    freq.set(inWord, inCount + 1);

    sumTtr += distinct / windowSize;
  }

  return sumTtr / windowCount;
}

/**
 * Run full local Chinese stylometric analysis on raw or cleaned text.
 */
export function analyzeStylometry(rawText: string): QuantitativeMetrics {
  if (!rawText || !rawText.trim()) {
    return createEmptyMetrics();
  }

  // Normalize dashes/ellipses/quotes cleanly before measurement
  const text = rawText
    .replace(/\r\n?/g, '\n')
    .replace(/(?:--|—{2,}|─{2,})/g, '——')
    .replace(/(?:\.{3,}|。{3,}|…+)/g, '……')
    .replace(/"([^"\n]{1,400})"/g, '“$1”');

  const nonWsText = text.replace(/\s+/g, '');
  const totalChars = nonWsText.length;
  if (totalChars === 0) {
    return createEmptyMetrics();
  }

  const per1kScale = 1000 / totalChars;

  // 1. Word segmentation
  const words = segmentChineseWords(text);
  const wordCount = words.length;

  // 2. Sentences (split on /[。！？]+/)
  const rawSentences = text.split(/[。！？!?]+/);
  const sentenceLengths: number[] = [];
  for (const s of rawSentences) {
    const cleaned = s.replace(/^[\s”」』’"'）)】]+|[\s“「『‘"'（(【]+$/g, '').replace(/\s+/g, '');
    if (cleaned.length > 0 && HANZI_REGEX.test(cleaned)) {
      sentenceLengths.push(cleaned.length);
    }
  }

  const sentenceCount = sentenceLengths.length;
  const sentenceLenMean =
    sentenceCount > 0
      ? sentenceLengths.reduce((acc, len) => acc + len, 0) / sentenceCount
      : 0;

  const sentenceLenStd =
    sentenceCount > 1
      ? Math.sqrt(
          sentenceLengths.reduce((acc, len) => acc + (len - sentenceLenMean) ** 2, 0) /
            sentenceCount,
        )
      : 0;

  // 3. Clauses (split on /[，；：、。！？]+/)
  const rawClauses = text.split(/[，；：、。！？,;:!?]+/);
  const clauseLengths: number[] = [];
  for (const c of rawClauses) {
    const cleaned = c.replace(/^[\s”」』’"'）)】]+|[\s“「『‘"'（(【]+$/g, '').replace(/\s+/g, '');
    if (cleaned.length > 0 && HANZI_REGEX.test(cleaned)) {
      clauseLengths.push(cleaned.length);
    }
  }
  const clauseLenMean =
    clauseLengths.length > 0
      ? clauseLengths.reduce((acc, len) => acc + len, 0) / clauseLengths.length
      : 0;

  // 4. MATTR (W = 100)
  const mattr = computeMattr(words, 100);

  // 5. Dialogue ratio (matching “...” and 「...」)
  const dialogueMatches = text.match(/“[^”]*”|「[^」]*」/g) ?? [];
  let dialogueChars = 0;
  for (const m of dialogueMatches) {
    dialogueChars += m.replace(/\s+/g, '').length;
  }
  const dialogueRatio = Math.min(1, dialogueChars / totalChars);

  // 6. Monosyllabic words, 4-char idioms, archaic words, function words
  let monosyllabicCount = 0;
  let fourCharCount = 0;
  let archaicCount = 0;

  const archaicSet = new Set(ARCHAIC_FEATURE_WORDS);
  const archaicMulti = new Set(ARCHAIC_FEATURE_WORDS.filter((w) => w.length > 1));
  const funcSet = new Set(CORE_FUNCTION_WORDS);
  const funcMulti = new Set(CORE_FUNCTION_WORDS.filter((w) => w.length > 1));

  const funcCounts: Record<string, number> = {};
  for (const fw of CORE_FUNCTION_WORDS) {
    funcCounts[fw] = 0;
  }

  for (let i = 0; i < wordCount; i++) {
    const token = words[i];
    const hanziOnly = token.replace(NON_HANZI_REGEX, '');
    const hLen = hanziOnly.length;

    if (hLen === 1) monosyllabicCount++;
    if (hLen === 4) fourCharCount++;

    // Match archaic feature words (with bigram check if segmenter split a 2-char archaic word)
    const nextToken = i + 1 < wordCount ? words[i + 1] : '';
    const pair = token + nextToken;

    if (archaicSet.has(token)) {
      archaicCount++;
    } else if (nextToken && archaicMulti.has(pair)) {
      archaicCount++;
    }

    // Match core function words
    if (funcSet.has(token)) {
      funcCounts[token] = (funcCounts[token] ?? 0) + 1;
    } else if (nextToken && funcMulti.has(pair)) {
      funcCounts[pair] = (funcCounts[pair] ?? 0) + 1;
    }
  }

  const monosyllabicWordRatio = wordCount > 0 ? monosyllabicCount / wordCount : 0;
  const fourCharIdiomPer1k = fourCharCount * per1kScale;
  const archaicWordPer1k = archaicCount * per1kScale;

  const functionWordFreq: Record<string, number> = {};
  for (const fw of CORE_FUNCTION_WORDS) {
    functionWordFreq[fw] = roundTo((funcCounts[fw] ?? 0) * per1kScale, 3);
  }

  // 7. Punctuation density per 1,000 chars
  const countMatches = (re: RegExp) => (nonWsText.match(re) ?? []).length;
  const punctuationPer1k: PunctuationDensity = {
    comma: roundTo(countMatches(/，/g) * per1kScale, 3),
    period: roundTo(countMatches(/。/g) * per1kScale, 3),
    dash: roundTo(countMatches(/——/g) * per1kScale, 3),
    ellipsis: roundTo(countMatches(/……/g) * per1kScale, 3),
    exclamation: roundTo(countMatches(/[！!]/g) * per1kScale, 3),
    question: roundTo(countMatches(/[？?]/g) * per1kScale, 3),
    semicolon: roundTo(countMatches(/；/g) * per1kScale, 3),
    colon: roundTo(countMatches(/：/g) * per1kScale, 3),
  };

  // 8. Compute all 14 Z-scores against CHINESE_LITERARY_BASELINE
  const rawMetricValues: Record<BaselineMetricKey, number> = {
    sentenceLenMean,
    sentenceLenStd,
    clauseLenMean,
    mattr,
    dialogueRatio,
    monosyllabicWordRatio,
    fourCharIdiomPer1k,
    archaicWordPer1k,
    dashPer1k: punctuationPer1k.dash,
    ellipsisPer1k: punctuationPer1k.ellipsis,
    exclamationPer1k: punctuationPer1k.exclamation,
    questionPer1k: punctuationPer1k.question,
    dePer1k: functionWordFreq['的'] ?? 0,
    lePer1k: functionWordFreq['了'] ?? 0,
  };

  const zScores = {} as Record<BaselineMetricKey, number>;
  for (const key of BASELINE_KEYS) {
    const { mean, std } = CHINESE_LITERARY_BASELINE[key];
    zScores[key] = roundTo((rawMetricValues[key] - mean) / std, 3);
  }

  return {
    totalChars,
    sentenceCount,
    sentenceLenMean: roundTo(sentenceLenMean, 2),
    sentenceLenStd: roundTo(sentenceLenStd, 2),
    clauseLenMean: roundTo(clauseLenMean, 2),
    mattr: roundTo(mattr, 4),
    dialogueRatio: roundTo(dialogueRatio, 4),
    monosyllabicWordRatio: roundTo(monosyllabicWordRatio, 4),
    fourCharIdiomPer1k: roundTo(fourCharIdiomPer1k, 2),
    archaicWordPer1k: roundTo(archaicWordPer1k, 2),
    punctuationPer1k,
    functionWordFreq,
    zScores,
  };
}

/**
 * Compute Burrows' Delta: mean absolute Z-score difference across all 14 baseline dimensions.
 */
export function computeBurrowsDelta(
  actual: QuantitativeMetrics,
  target: QuantitativeMetrics,
): number {
  let sumAbsDiff = 0;
  for (const key of BASELINE_KEYS) {
    const a = actual.zScores[key] ?? 0;
    const b = target.zScores[key] ?? 0;
    sumAbsDiff += Math.abs(a - b);
  }
  return roundTo(sumAbsDiff / BASELINE_KEYS.length, 3);
}

export interface ChunkSampleMeta {
  index: number;
  text: string;
  charCount: number;
  dialogueRatio: number;
  sentenceLenStd: number;
  reason: string;
}

/**
 * Stratified sampling across narrative positions and stylistic extremes.
 * If chunks.length <= 8, returns all chunks unchanged.
 */
export function stratifiedSampleChunks(chunks: string[], maxSamples = 10): string[] {
  return stratifiedSampleChunksWithMeta(chunks, maxSamples).map((item) => item.text);
}

/**
 * Detailed stratified sampling returning selection reasons for transparent inspection in UI.
 */
export function stratifiedSampleChunksWithMeta(
  chunks: string[],
  maxSamples = 10,
): ChunkSampleMeta[] {
  const n = chunks.length;
  if (n === 0) return [];

  const analyzed = chunks.map((text, index) => {
    const m = analyzeStylometry(text);
    return {
      index,
      text,
      charCount: m.totalChars,
      dialogueRatio: m.dialogueRatio,
      sentenceLenStd: m.sentenceLenStd,
    };
  });

  if (n <= 8) {
    return analyzed.map((item) => ({
      ...item,
      reason: '全量保留',
    }));
  }

  const limit = Math.max(1, Math.min(maxSamples, n));
  const reasonMap = new Map<number, string>();

  const tryPick = (idx: number, reason: string) => {
    if (reasonMap.size >= limit) return;
    if (!reasonMap.has(idx)) {
      reasonMap.set(idx, reason);
    }
  };

  // 1. Structural positions: beginning, middle, end
  tryPick(0, '篇首位置');
  tryPick(Math.floor((n - 1) / 2), '篇中位置');
  tryPick(n - 1, '篇末位置');

  // 2. Top 2 highest dialogue ratio
  const byDialogueDesc = [...analyzed].sort((a, b) => b.dialogueRatio - a.dialogueRatio);
  let pickedHighDlg = 0;
  for (const item of byDialogueDesc) {
    if (pickedHighDlg >= 2) break;
    if (!reasonMap.has(item.index)) {
      tryPick(item.index, '高对话极值');
      pickedHighDlg++;
    }
  }

  // 3. Top 2 lowest dialogue ratio
  const byDialogueAsc = [...analyzed].sort((a, b) => a.dialogueRatio - b.dialogueRatio);
  let pickedLowDlg = 0;
  for (const item of byDialogueAsc) {
    if (pickedLowDlg >= 2) break;
    if (!reasonMap.has(item.index)) {
      tryPick(item.index, '低对话极值');
      pickedLowDlg++;
    }
  }

  // 4. Top 2 highest sentence length variance
  const byStdDesc = [...analyzed].sort((a, b) => b.sentenceLenStd - a.sentenceLenStd);
  let pickedHighStd = 0;
  for (const item of byStdDesc) {
    if (pickedHighStd >= 2) break;
    if (!reasonMap.has(item.index)) {
      tryPick(item.index, '句长高波动');
      pickedHighStd++;
    }
  }

  // 5. Fill remaining slots with uniform spacing
  const remainingNeeded = limit - reasonMap.size;
  if (remainingNeeded > 0) {
    const unselected = analyzed
      .map((item) => item.index)
      .filter((idx) => !reasonMap.has(idx));
    for (let k = 0; k < remainingNeeded && k < unselected.length; k++) {
      const pos = Math.floor(((k + 0.5) * unselected.length) / remainingNeeded);
      const chosenIdx = unselected[Math.min(pos, unselected.length - 1)];
      tryPick(chosenIdx, '均匀分层抽样');
    }
    // Guarantee exact fill if rounding collided
    for (const idx of unselected) {
      if (reasonMap.size >= limit) break;
      tryPick(idx, '均匀分层抽样');
    }
  }

  return Array.from(reasonMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([idx, reason]) => ({
      ...analyzed[idx],
      reason,
    }));
}
