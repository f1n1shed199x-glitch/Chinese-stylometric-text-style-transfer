import { BASELINE_KEYS, CHINESE_LITERARY_BASELINE } from '../config/baseline';
import { FAST_MODEL, PRO_MODEL } from '../config/models';
import { retrieveExemplars } from '../engine/exemplarRetriever';
import { compileStylePrompt } from '../engine/promptCompiler';
import {
  analyzeStylometry,
  cleanAndChunkText,
  computeBurrowsDelta,
  stratifiedSampleChunks,
} from '../engine/stylometryEngine';
import type {
  BaselineMetricKey,
  CritiqueReport,
  MetricGap,
  QualitativeRules,
  QuantitativeMetrics,
  SceneExemplar,
  SceneType,
  StyleIntensity,
  StyleProfile,
} from '../types/stylometry';

export interface MapChunkResult {
  sceneType: SceneType;
  rhythmNotes: string[];
  imageryNotes: string[];
  lexiconNotes: string[];
  excerpt: string;
  whyRepresentative: string;
  keywords: string[];
}

export interface BuildProfileParams {
  name: string;
  authorHint?: string;
  rawText: string;
  sourceDocNames: string[];
  useProModel: boolean;
  modelId?: string;
  signal?: AbortSignal;
  onProgress: (stage: string, percent: number, detail: string) => void;
}

class HttpRequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'HttpRequestError';
    this.status = status;
  }
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('任务已中止', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new DOMException('任务已中止', 'AbortError'));
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Exponential backoff retry helper (up to 2 retries by default).
 * Does not retry aborted tasks or non-transient 400/401/403/404 client errors.
 */
export async function callWithRetry<T>(
  fn: () => Promise<T>,
  options?: { maxRetries?: number; baseDelayMs?: number; signal?: AbortSignal },
): Promise<T> {
  const maxRetries = options?.maxRetries ?? 2;
  const baseDelayMs = options?.baseDelayMs ?? 900;
  const signal = options?.signal;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('任务已中止', 'AbortError');
    }
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (isAbortError(err)) {
        throw err;
      }
      if (err instanceof HttpRequestError && err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err;
      }
      if (attempt < maxRetries) {
        const delay = baseDelayMs * 2 ** attempt + Math.round(Math.random() * 250);
        await sleepWithAbort(delay, signal);
      }
    }
  }

  throw lastError;
}

async function postJson<T>(
  url: string,
  payload: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  const text = await res.text();
  let parsed: { data?: T; error?: string } | null = null;
  try {
    parsed = JSON.parse(text) as { data?: T; error?: string };
  } catch {
    if (!res.ok) {
      throw new HttpRequestError(`接口请求失败 (${res.status})`, res.status);
    }
    throw new HttpRequestError(
      '接口返回了非 JSON 内容（可能后端服务正在重启），请刷新页面后重试。',
      502,
    );
  }

  if (!res.ok) {
    throw new HttpRequestError(
      parsed?.error || `服务端返回错误 (${res.status})`,
      res.status,
    );
  }

  if (!parsed || parsed.data === undefined) {
    throw new Error(parsed?.error || '服务端未返回有效的数据负载，请稍后重试。');
  }
  return parsed.data;
}

function buildQuantitativeSummaryText(metrics: QuantitativeMetrics): string {
  const lines: string[] = [
    `- 语料总字数：${metrics.totalChars} 字（共 ${metrics.sentenceCount} 个整句）`,
    `- 整句均长：${metrics.sentenceLenMean.toFixed(1)} 字（标准差 ±${metrics.sentenceLenStd.toFixed(1)}，Z = ${metrics.zScores.sentenceLenMean.toFixed(2)}）`,
    `- 意合分句均长：${metrics.clauseLenMean.toFixed(1)} 字（Z = ${metrics.zScores.clauseLenMean.toFixed(2)}）`,
    `- 词汇丰富度 MATTR(W=100)：${metrics.mattr.toFixed(3)}（Z = ${metrics.zScores.mattr.toFixed(2)}）`,
    `- 对话篇幅占比：${(metrics.dialogueRatio * 100).toFixed(1)}%（Z = ${metrics.zScores.dialogueRatio.toFixed(2)}）`,
    `- 单音节词比例：${(metrics.monosyllabicWordRatio * 100).toFixed(1)}%（Z = ${metrics.zScores.monosyllabicWordRatio.toFixed(2)}）`,
    `- 四字格密度：${metrics.fourCharIdiomPer1k.toFixed(1)} /千字（Z = ${metrics.zScores.fourCharIdiomPer1k.toFixed(2)}）`,
    `- 文言成分密度：${metrics.archaicWordPer1k.toFixed(1)} /千字（Z = ${metrics.zScores.archaicWordPer1k.toFixed(2)}）`,
    `- 标点密度（每千字）：破折号 ${metrics.punctuationPer1k.dash.toFixed(1)}、省略号 ${metrics.punctuationPer1k.ellipsis.toFixed(1)}、感叹号 ${metrics.punctuationPer1k.exclamation.toFixed(1)}、问号 ${metrics.punctuationPer1k.question.toFixed(1)}`,
  ];

  const significant = BASELINE_KEYS.filter((k) => Math.abs(metrics.zScores[k] ?? 0) >= 1.2)
    .sort((a, b) => Math.abs(metrics.zScores[b]) - Math.abs(metrics.zScores[a]))
    .map((k) => {
      const z = metrics.zScores[k];
      const dir = z > 0 ? '显著偏高' : '显著偏低';
      return `${CHINESE_LITERARY_BASELINE[k].label}(${z > 0 ? '+' : ''}${z.toFixed(2)}σ，${dir})`;
    });

  lines.push(
    `- 显著偏离基准维度（|Z| ≥ 1.2）：${significant.length > 0 ? significant.join('；') : '整体接近现代汉语均值，风格特征较均衡'}`,
  );

  const topFw = Object.entries(metrics.functionWordFreq)
    .filter(([, freq]) => freq > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([w, freq]) => `“${w}”(${freq.toFixed(1)}/千字)`);

  if (topFw.length > 0) {
    lines.push(`- Top 10 高频虚词：${topFw.join('、')}`);
  }

  return lines.join('\n');
}

const VALID_SCENE_TYPES: SceneType[] = [
  'narration',
  'dialogue',
  'scenery',
  'psychology',
  'action',
];

function sanitizeSceneType(val: string): SceneType {
  return VALID_SCENE_TYPES.includes(val as SceneType) ? (val as SceneType) : 'narration';
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Select up to 12 balanced SceneExemplars across the 5 scene types using round-robin bucketing.
 */
function selectBalancedExemplars(
  mapResults: Array<{ chunkIndex: number; chunkText: string; result: MapChunkResult }>,
  maxCount = 12,
): SceneExemplar[] {
  const buckets = new Map<SceneType, SceneExemplar[]>();
  for (const st of VALID_SCENE_TYPES) {
    buckets.set(st, []);
  }

  const seenExcerpts = new Set<string>();

  for (const item of mapResults) {
    const sceneType = sanitizeSceneType(item.result.sceneType);
    let excerpt = (item.result.excerpt || '').trim();
    if (excerpt.length < 40) {
      excerpt = item.chunkText.slice(0, Math.min(360, item.chunkText.length)).trim();
    }
    const fingerprint = excerpt.slice(0, 60);
    if (seenExcerpts.has(fingerprint)) continue;
    seenExcerpts.add(fingerprint);

    buckets.get(sceneType)?.push({
      id: generateId('ex'),
      sceneType,
      text: excerpt,
      whyRepresentative: (item.result.whyRepresentative || '').trim() || '体现该场景下的典型句法与用词节奏。',
      keywords: Array.isArray(item.result.keywords)
        ? item.result.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 6)
        : [],
    });
  }

  // Round-robin pick across scene types to maximize scene diversity
  const selected: SceneExemplar[] = [];
  let madeProgress = true;
  while (selected.length < maxCount && madeProgress) {
    madeProgress = false;
    for (const st of VALID_SCENE_TYPES) {
      if (selected.length >= maxCount) break;
      const list = buckets.get(st);
      if (list && list.length > 0) {
        const next = list.shift();
        if (next) {
          selected.push(next);
          madeProgress = true;
        }
      }
    }
  }

  return selected;
}

/**
 * Run concurrency-limited async workers over an array of tasks, skipping single failures.
 */
async function runWithConcurrency<TInput, TOutput>(
  items: TInput[],
  concurrency: number,
  worker: (item: TInput, index: number) => Promise<TOutput>,
  signal?: AbortSignal,
): Promise<Array<{ index: number; status: 'fulfilled'; value: TOutput } | { index: number; status: 'rejected'; reason: unknown }>> {
  const results: Array<
    | { index: number; status: 'fulfilled'; value: TOutput }
    | { index: number; status: 'rejected'; reason: unknown }
  > = new Array(items.length);

  let cursor = 0;

  const runner = async () => {
    while (cursor < items.length) {
      if (signal?.aborted) {
        throw new DOMException('任务已中止', 'AbortError');
      }
      const currentIdx = cursor++;
      try {
        const value = await worker(items[currentIdx], currentIdx);
        results[currentIdx] = { index: currentIdx, status: 'fulfilled', value };
      } catch (err) {
        if (isAbortError(err)) {
          throw err;
        }
        results[currentIdx] = { index: currentIdx, status: 'rejected', reason: err };
      }
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

/**
 * Stage 2 End-to-End 4-Step Map-Reduce Style Profile Compilation Pipeline.
 */
export async function buildStyleProfileFromText(
  params: BuildProfileParams,
): Promise<StyleProfile> {
  const {
    name,
    authorHint,
    rawText,
    sourceDocNames,
    useProModel,
    modelId,
    signal,
    onProgress,
  } = params;

  if (signal?.aborted) {
    throw new DOMException('任务已中止', 'AbortError');
  }

  // Step 1: Clean & Stratified Chunk Sampling (0% -> 10%)
  onProgress('清洗与切块', 5, '正在规范化中文标点、过滤页码章节并切分自然段……');
  const { cleanedText, chunks } = cleanAndChunkText(rawText);
  if (!cleanedText || chunks.length === 0) {
    throw new Error('语料清洗后无有效正文，请检查输入文本。');
  }
  const sampledChunks = stratifiedSampleChunks(chunks, 10);
  onProgress(
    '清洗与切块',
    10,
    `清洗完成：共 ${chunks.length} 个文本块，分层抽取 ${sampledChunks.length} 个代表块进入提炼。`,
  );

  // Step 2: Local Quantitative Stylometry (10% -> 25%)
  if (signal?.aborted) {
    throw new DOMException('任务已中止', 'AbortError');
  }
  onProgress('本地文体学计算', 18, '正在基于原生分词测算 14 维基准 Z-score 与虚词频次……');
  const quantitative = analyzeStylometry(cleanedText);
  onProgress(
    '本地文体学计算',
    25,
    `量化指纹测绘完成（有效字数 ${quantitative.totalChars.toLocaleString()} 字，MATTR ${quantitative.mattr.toFixed(3)}）。`,
  );

  // Step 3: Map Phase Concurrent Extraction (25% -> 75%, max concurrency = 2)
  const totalSamples = sampledChunks.length;
  let completedCount = 0;
  let failedCount = 0;

  onProgress(
    'Map 并发提炼',
    26,
    `正在启动并发分析（上限 2 路），共需分析 ${totalSamples} 个抽样块……`,
  );

  const mapTaskOutcomes = await runWithConcurrency(
    sampledChunks,
    2,
    async (chunkText, idx) => {
      const data = await callWithRetry(
        () =>
          postJson<MapChunkResult>(
            '/api/gemini/map-chunk',
            {
              chunkText,
              chunkIndex: idx,
              totalChunks: totalSamples,
              modelId: FAST_MODEL,
            },
            signal,
          ),
        { maxRetries: 2, signal },
      );

      completedCount++;
      const pct = Math.round(25 + (completedCount / totalSamples) * 50);
      onProgress(
        'Map 并发提炼',
        pct,
        `已完成第 ${completedCount}/${totalSamples} 个抽样块特征提炼（当前块 #${idx + 1}）`,
      );
      return { chunkIndex: idx, chunkText, result: data };
    },
    signal,
  );

  const successfulMaps: Array<{
    chunkIndex: number;
    chunkText: string;
    result: MapChunkResult;
  }> = [];

  let firstFailureReason: string | null = null;
  for (const outcome of mapTaskOutcomes) {
    if (!outcome) continue;
    if (outcome.status === 'fulfilled') {
      successfulMaps.push(outcome.value);
    } else {
      failedCount++;
      const msg =
        outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      if (!firstFailureReason) firstFailureReason = msg;
      console.warn(`[MoWen Map] 块 #${outcome.index + 1} 提取失败，已跳过：`, msg);
    }
  }

  if (successfulMaps.length === 0) {
    throw new Error(
      firstFailureReason || 'Map 阶段所有抽样块均提取失败，请检查网络或 API 密钥配置。',
    );
  }

  if (failedCount > 0) {
    onProgress(
      'Map 并发提炼',
      75,
      `Map 阶段完成：成功 ${successfulMaps.length} 块，跳过 ${failedCount} 个失败块。`,
    );
  } else {
    onProgress(
      'Map 并发提炼',
      75,
      `全部 ${successfulMaps.length} 个抽样块微观观察已收集完毕。`,
    );
  }

  // Step 4: Reduce Phase Global Qualitative Synthesis (75% -> 100%)
  if (signal?.aborted) {
    throw new DOMException('任务已中止', 'AbortError');
  }

  const reduceModel = modelId?.trim() || (useProModel ? PRO_MODEL : FAST_MODEL);
  onProgress(
    'Reduce 规则合成',
    82,
    `正在调用 ${reduceModel} 综合定量 Z-score 与局部观察，编译全局质性写作法则……`,
  );

  const zScoreSummary = buildQuantitativeSummaryText(quantitative);
  const compactObservations = successfulMaps.map((m) => ({
    chunkIndex: m.chunkIndex + 1,
    sceneType: sanitizeSceneType(m.result.sceneType),
    rhythmNotes: m.result.rhythmNotes ?? [],
    imageryNotes: m.result.imageryNotes ?? [],
    lexiconNotes: m.result.lexiconNotes ?? [],
    whyRepresentative: m.result.whyRepresentative ?? '',
    keywords: m.result.keywords ?? [],
  }));

  const rawQualitative = await callWithRetry(
    () =>
      postJson<QualitativeRules>(
        '/api/gemini/reduce-profile',
        {
          profileName: name.trim() || '未命名文风资产',
          authorHint: authorHint?.trim() || undefined,
          zScoreSummary,
          mapObservations: compactObservations,
          useProModel,
          modelId: reduceModel,
        },
        signal,
      ),
    { maxRetries: 2, signal },
  );

  const qualitative: QualitativeRules = {
    styleSummary: (rawQualitative.styleSummary || '').trim(),
    narrativeVoice: (rawQualitative.narrativeVoice || '').trim(),
    rhythmAndSyntax: Array.isArray(rawQualitative.rhythmAndSyntax)
      ? rawQualitative.rhythmAndSyntax.map((s) => String(s).trim()).filter(Boolean)
      : [],
    imageryAndSensory: Array.isArray(rawQualitative.imageryAndSensory)
      ? rawQualitative.imageryAndSensory.map((s) => String(s).trim()).filter(Boolean)
      : [],
    lexiconStyle: Array.isArray(rawQualitative.lexiconStyle)
      ? rawQualitative.lexiconStyle.map((s) => String(s).trim()).filter(Boolean)
      : [],
    dialogueStyle: Array.isArray(rawQualitative.dialogueStyle)
      ? rawQualitative.dialogueStyle.map((s) => String(s).trim()).filter(Boolean)
      : [],
    antiPatterns: Array.isArray(rawQualitative.antiPatterns)
      ? rawQualitative.antiPatterns.map((s) => String(s).trim()).filter(Boolean)
      : [],
  };

  const exemplars = selectBalancedExemplars(successfulMaps, 12);
  const now = new Date().toISOString();

  const profile: StyleProfile = {
    id: generateId('profile'),
    name: name.trim() || '未命名文风资产',
    authorHint: authorHint?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
    sourceDocNames: sourceDocNames.length > 0 ? sourceDocNames : ['直接粘贴语料'],
    quantitative,
    qualitative,
    exemplars,
  };

  onProgress(
    '编译完成',
    100,
    `已合成 7 维质性写作法则与 ${exemplars.length} 条分场景原文范例，可在下方进行人工审校。`,
  );

  return profile;
}

// ============================================================================
// STAGE 3: Controlled Transfer, Critic Evaluation, and Targeted Refinement
// ============================================================================

export interface GenerateStyledTextParams {
  profile: StyleProfile;
  sourceText: string;
  intensity: StyleIntensity;
  useProModel: boolean;
  modelId?: string;
  signal?: AbortSignal;
  onProgress?: (msg: string) => void;
}

export interface GenerateStyledTextResult {
  outputText: string;
  compiledPrompt: string;
  usedExemplars: SceneExemplar[];
  translatedRules: string[];
  detectedScene: SceneType;
}

function splitLongTextIntoWindows(text: string, minLen = 600, maxLen = 900): string[] {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((p) => p.trim())
    .filter(Boolean);

  if (paragraphs.length === 0) return [];

  const windows: string[] = [];
  let buffer: string[] = [];
  let bufferLen = 0;

  const flush = () => {
    if (buffer.length > 0) {
      windows.push(buffer.join('\n\n'));
      buffer = [];
      bufferLen = 0;
    }
  };

  for (const para of paragraphs) {
    if (para.length > maxLen) {
      flush();
      const sentences = para.match(/[^。！？!?]+[。！？!?]+["”」』]?|[^。！？!?]+$/g) ?? [para];
      let sub = '';
      for (const s of sentences) {
        if (sub.length > 0 && sub.length + s.length > maxLen) {
          windows.push(sub.trim());
          sub = s;
        } else {
          sub += s;
        }
      }
      if (sub.trim()) windows.push(sub.trim());
      continue;
    }

    if (bufferLen === 0) {
      buffer.push(para);
      bufferLen = para.length;
      if (bufferLen >= minLen) flush();
      continue;
    }

    if (bufferLen + para.length <= maxLen) {
      buffer.push(para);
      bufferLen += para.length;
      if (bufferLen >= minLen) flush();
    } else {
      flush();
      buffer.push(para);
      bufferLen = para.length;
      if (bufferLen >= minLen) flush();
    }
  }
  flush();

  if (windows.length >= 2 && windows[windows.length - 1].length < 220) {
    const tail = windows.pop()!;
    windows[windows.length - 1] = `${windows[windows.length - 1]}\n\n${tail}`;
  }

  return windows;
}

function stripOuterCommentary(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:\w+)?\s*([\s\S]*?)\s*```$/);
  return (fenced ? fenced[1] : trimmed).trim();
}

/**
 * Controlled literary style transfer supporting single-pass (<= 1200 chars)
 * and sliding-window paragraph continuation (> 1200 chars with 180-char context bridge).
 */
export async function generateStyledText(
  params: GenerateStyledTextParams,
): Promise<GenerateStyledTextResult> {
  const { profile, sourceText, intensity, useProModel, modelId, signal, onProgress } = params;
  const trimmedSource = sourceText.trim();
  if (!trimmedSource) {
    throw new Error('请输入待仿写的源文本。');
  }

  const targetModel = modelId?.trim() || (useProModel ? PRO_MODEL : FAST_MODEL);
  const { detectedScene, selected: usedExemplars } = retrieveExemplars(
    trimmedSource,
    profile.exemplars,
    3,
  );

  const previewCompiled = compileStylePrompt({
    profile,
    sourceText: trimmedSource,
    intensity,
    selectedExemplars: usedExemplars,
  });

  if (trimmedSource.length <= 1200) {
    onProgress?.(`正在调用 ${targetModel} 以意群为颗粒度生成初稿……`);
    const res = await callWithRetry(
      () =>
        postJson<{ outputText: string }>(
          '/api/gemini/transfer',
          {
            systemInstruction: previewCompiled.systemInstruction,
            userPrompt: previewCompiled.userPrompt,
            useProModel,
            modelId: targetModel,
          },
          signal,
        ),
      { maxRetries: 2, signal },
    );

    return {
      outputText: stripOuterCommentary(res.outputText),
      compiledPrompt: previewCompiled.systemInstruction,
      usedExemplars,
      translatedRules: previewCompiled.translatedRules,
      detectedScene,
    };
  }

  // Long-text sliding window mode (> 1200 chars)
  const windows = splitLongTextIntoWindows(trimmedSource, 600, 900);
  const rewrittenParts: string[] = [];
  let previousContext: string | undefined;

  for (let i = 0; i < windows.length; i++) {
    if (signal?.aborted) {
      throw new DOMException('任务已中止', 'AbortError');
    }
    onProgress?.(`正在滑动窗口仿写第 ${i + 1}/${windows.length} 段（承接上文文气）……`);

    const windowText = windows[i];
    const windowRetrieval = retrieveExemplars(windowText, profile.exemplars, 3);
    const compiled = compileStylePrompt({
      profile,
      sourceText: windowText,
      intensity,
      selectedExemplars:
        windowRetrieval.selected.length > 0 ? windowRetrieval.selected : usedExemplars,
      previousContext,
    });

    const res = await callWithRetry(
      () =>
        postJson<{ outputText: string }>(
          '/api/gemini/transfer',
          {
            systemInstruction: compiled.systemInstruction,
            userPrompt: compiled.userPrompt,
            useProModel,
            modelId: targetModel,
          },
          signal,
        ),
      { maxRetries: 2, signal },
    );

    const cleanedPart = stripOuterCommentary(res.outputText);
    rewrittenParts.push(cleanedPart);
    previousContext = cleanedPart.slice(-180);
  }

  return {
    outputText: rewrittenParts.join('\n\n'),
    compiledPrompt: previewCompiled.systemInstruction,
    usedExemplars,
    translatedRules: previewCompiled.translatedRules,
    detectedScene,
  };
}

interface CoreGapSpec {
  key: BaselineMetricKey;
  label: string;
  getVal: (m: QuantitativeMetrics) => number;
  floor: number;
}

const CORE_GAP_SPECS: CoreGapSpec[] = [
  { key: 'sentenceLenMean', label: '整句平均字数', getVal: (m) => m.sentenceLenMean, floor: 8 },
  { key: 'clauseLenMean', label: '意合分句长度', getVal: (m) => m.clauseLenMean, floor: 4 },
  { key: 'dePer1k', label: '“的”字密度(千字)', getVal: (m) => m.functionWordFreq['的'] ?? 0, floor: 10 },
  { key: 'archaicWordPer1k', label: '文言成分密度(千字)', getVal: (m) => m.archaicWordPer1k, floor: 4 },
  { key: 'dashPer1k', label: '破折号密度(千字)', getVal: (m) => m.punctuationPer1k.dash, floor: 2 },
  { key: 'dialogueRatio', label: '对话篇幅占比', getVal: (m) => m.dialogueRatio, floor: 0.15 },
];

export interface EvaluateTransferParams {
  profile: StyleProfile;
  sourceText: string;
  generatedText: string;
  round: number;
  modelId?: string;
  signal?: AbortSignal;
}

/**
 * Evaluate transfer quality via local Burrows' Delta recalculation + LLM semantic fidelity critique.
 */
export async function evaluateTransferQuality(
  params: EvaluateTransferParams,
): Promise<CritiqueReport> {
  const { profile, sourceText, generatedText, round, modelId, signal } = params;

  const beforeMetrics = analyzeStylometry(sourceText);
  const afterMetrics = analyzeStylometry(generatedText);

  const beforeDelta = computeBurrowsDelta(beforeMetrics, profile.quantitative);
  const afterDelta = computeBurrowsDelta(afterMetrics, profile.quantitative);
  const deltaImprovementPct =
    beforeDelta > 0.001
      ? Math.round(((beforeDelta - afterDelta) / beforeDelta) * 1000) / 10
      : 0;

  const isShortText = sourceText.replace(/\s+/g, '').length < 200;
  const warnLimit = isShortText ? 45 : 28;
  const failLimit = isShortText ? 80 : 52;

  const metricGaps: MetricGap[] = CORE_GAP_SPECS.map((spec) => {
    const targetValue = spec.getVal(profile.quantitative);
    const actualValue = spec.getVal(afterMetrics);
    const denom = Math.max(Math.abs(targetValue), spec.floor);
    const deviationPct = Math.round(((actualValue - targetValue) / denom) * 1000) / 10;
    const absDev = Math.abs(deviationPct);
    const status: MetricGap['status'] =
      absDev <= warnLimit ? 'ok' : absDev <= failLimit ? 'warn' : 'fail';

    return {
      key: spec.key,
      label: spec.label,
      targetValue: Math.round(targetValue * 1000) / 1000,
      actualValue: Math.round(actualValue * 1000) / 1000,
      deviationPct,
      status,
    };
  });

  const metricSummaryLines = [
    `Burrows' Delta 距离变化：${beforeDelta.toFixed(3)} → ${afterDelta.toFixed(3)}（贴近度变化 ${deltaImprovementPct >= 0 ? '+' : ''}${deltaImprovementPct}%）`,
    isShortText ? '注意：源文本不足 200 字，局部标点与密度统计仅作宽松参考。' : '',
    ...metricGaps.map(
      (g) =>
        `- ${g.label}：目标 ${g.targetValue} vs 改写 ${g.actualValue}（偏差 ${g.deviationPct >= 0 ? '+' : ''}${g.deviationPct}%，状态：${g.status}）`,
    ),
  ]
    .filter(Boolean)
    .join('\n');

  const critiqueModel = modelId?.trim() || FAST_MODEL;

  const llmReview = await callWithRetry(
    () =>
      postJson<{
        semanticFidelityScore: number;
        fluencyScore: number;
        violatedAntiPatterns: string[];
        actionableFeedback: string[];
      }>(
        '/api/gemini/critique',
        {
          profileName: profile.name,
          styleSummary: profile.qualitative.styleSummary,
          antiPatterns: profile.qualitative.antiPatterns,
          sourceText,
          generatedText,
          metricSummary: metricSummaryLines,
          modelId: critiqueModel,
        },
        signal,
      ),
    { maxRetries: 2, signal },
  );

  const semanticFidelityScore = Math.max(
    0,
    Math.min(100, Math.round(Number(llmReview.semanticFidelityScore) || 0)),
  );
  const fluencyScore = Math.max(
    0,
    Math.min(100, Math.round(Number(llmReview.fluencyScore) || 0)),
  );
  const violatedAntiPatterns = Array.isArray(llmReview.violatedAntiPatterns)
    ? llmReview.violatedAntiPatterns.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const actionableFeedback = Array.isArray(llmReview.actionableFeedback)
    ? llmReview.actionableFeedback.map((s) => String(s).trim()).filter(Boolean)
    : [];

  const passed =
    semanticFidelityScore >= 82 && fluencyScore >= 80 && violatedAntiPatterns.length === 0;

  return {
    round,
    beforeDelta,
    afterDelta,
    deltaImprovementPct,
    semanticFidelityScore,
    fluencyScore,
    metricGaps,
    violatedAntiPatterns,
    actionableFeedback,
    passed,
  };
}

export interface RefineStyledTextParams {
  profile: StyleProfile;
  sourceText: string;
  draftText: string;
  critique: CritiqueReport;
  intensity: StyleIntensity;
  useProModel: boolean;
  modelId?: string;
  signal?: AbortSignal;
}

/**
 * Targeted refinement pass driven by CriticReport metric gaps, anti-patterns, and feedback.
 */
export async function refineStyledText(params: RefineStyledTextParams): Promise<string> {
  const { profile, sourceText, draftText, critique, intensity, useProModel, modelId, signal } =
    params;

  const targetModel = modelId?.trim() || (useProModel ? PRO_MODEL : FAST_MODEL);

  const failingGaps = critique.metricGaps.filter((g) => g.status !== 'ok');
  const gapInstructions =
    failingGaps.length > 0
      ? failingGaps
          .map(
            (g) =>
              `- ${g.label}：目标 ${g.targetValue}，当前草稿 ${g.actualValue}（偏差 ${g.deviationPct >= 0 ? '+' : ''}${g.deviationPct}%），请向目标值自然靠拢。`,
          )
          .join('\n')
      : '- 各项定量文体指标整体达标，重点优化局部语感与文学自然度。';

  const antiInstructions =
    critique.violatedAntiPatterns.length > 0
      ? critique.violatedAntiPatterns.map((a, i) => `${i + 1}. 必须消除禁忌项：${a}`).join('\n')
      : '（无禁忌项违规）';

  const feedbackInstructions =
    critique.actionableFeedback.length > 0
      ? critique.actionableFeedback.map((f, i) => `${i + 1}. ${f}`).join('\n')
      : '1. 在忠实原意的前提下进一步打磨目标作家的节奏与呼吸感。';

  const systemInstruction = `你是“墨纹 MoWen”定向精修引擎（Refiner）。请依据质检诊断单，对当前仿写草稿执行精准修订。
核心要求：
1. 目标文风：${profile.name}（强度：${intensity === 'light' ? '轻度润色' : intensity === 'deep' ? '深度仿写' : '标准迁移'}）。
2. 总纲参考：${profile.qualitative.styleSummary}
3. 以「意群」为修订颗粒度，优先修复诊断单指出的指标偏离、禁忌违规与保真/流畅度短板，切忌破坏已经写得精彩的句段。
4. 100% 忠实于源文本的事实、人物与因果逻辑。
5. 仅输出精修后的纯文学正文，严禁输出任何解释性前后缀、修改说明或 Markdown 标记。`;

  const userPrompt = `【源文本（事实基准）】：
${sourceText.trim()}

【当前第 ${critique.round} 轮仿写草稿】：
${draftText.trim()}

【本次质检诊断单（定向修改依据）】：
- 当前评分：原意保真 ${critique.semanticFidelityScore}/100，语言流畅 ${critique.fluencyScore}/100，Burrows' Delta ${critique.afterDelta.toFixed(3)}
- 偏离的定量文体指标：
${gapInstructions}
- 触发的写作禁忌：
${antiInstructions}
- 具体修改建议：
${feedbackInstructions}

请直接输出定向精修后的完整中文文学正文：`;

  const res = await callWithRetry(
    () =>
      postJson<{ outputText: string }>(
        '/api/gemini/refine',
        {
          systemInstruction,
          userPrompt,
          useProModel,
          modelId: targetModel,
        },
        signal,
      ),
    { maxRetries: 2, signal },
  );

  return stripOuterCommentary(res.outputText);
}

