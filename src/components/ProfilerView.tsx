import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  Download,
  FileText,
  Layers,
  Loader2,
  Play,
  Plus,
  Save,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { CHINESE_LITERARY_BASELINE, FUNCTION_WORD_GROUPS } from '../config/baseline';
import type { ActiveModelSelection } from '../config/models';
import { SAMPLE_CORPORA, type SampleCorpusItem } from '../data/sampleCorpus';
import {
  analyzeStylometry,
  cleanAndChunkText,
  stratifiedSampleChunksWithMeta,
  type ChunkSampleMeta,
} from '../engine/stylometryEngine';
import { buildStyleProfileFromText } from '../services/geminiPipeline';
import { exportProfileToJson } from '../services/storageService';
import type {
  QualitativeRules,
  QuantitativeMetrics,
  SceneType,
  StyleProfile,
} from '../types/stylometry';
import { StyleRadarChart, ZScoreBarChart } from './StyleRadarChart';

interface UploadedDoc {
  name: string;
  charCount: number;
  content: string;
}

interface LocalAnalysisResult {
  profileName: string;
  analyzedAt: string;
  metrics: QuantitativeMetrics;
  cleanedChars: number;
  totalChunks: number;
  sampledChunks: ChunkSampleMeta[];
}

interface PipelineProgressState {
  stage: string;
  percent: number;
  detail: string;
}

interface ProfilerViewProps {
  modelSelection: ActiveModelSelection;
  editingProfile: StyleProfile | null;
  onClearEditingProfile?: () => void;
  onSaveProfile: (profile: StyleProfile) => void;
  onSetActiveAndGoStudio: (profile: StyleProfile) => void;
  onLocalProfilePreview?: (name: string) => void;
}

const SCENE_TABS: Array<{ key: 'all' | SceneType; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'narration', label: '叙述' },
  { key: 'dialogue', label: '对话' },
  { key: 'scenery', label: '景物' },
  { key: 'psychology', label: '心理' },
  { key: 'action', label: '动作' },
];

const SCENE_LABEL_MAP: Record<SceneType, string> = {
  narration: '叙述',
  dialogue: '对话',
  scenery: '景物',
  psychology: '心理',
  action: '动作',
};

type RuleListKey =
  | 'rhythmAndSyntax'
  | 'imageryAndSensory'
  | 'lexiconStyle'
  | 'dialogueStyle'
  | 'antiPatterns';

const RULE_LIST_SECTIONS: Array<{
  key: RuleListKey;
  title: string;
  placeholder: string;
  isWarning?: boolean;
}> = [
  {
    key: 'rhythmAndSyntax',
    title: '句法与节奏规则',
    placeholder: '新增一条句长、意群切分或标点停顿规则……',
  },
  {
    key: 'imageryAndSensory',
    title: '意象与感官偏好',
    placeholder: '新增一条景物烘托、感官视角或修辞规则……',
  },
  {
    key: 'lexiconStyle',
    title: '用词与虚词风格',
    placeholder: '新增一条雅俗尺度、文白比例或虚词搭配规则……',
  },
  {
    key: 'dialogueStyle',
    title: '对话与口吻特征',
    placeholder: '新增一条对白节奏、引导语或潜台词规则……',
  },
  {
    key: 'antiPatterns',
    title: '写作禁忌清单（Anti-Patterns）',
    placeholder: '新增一条仿写时严禁出现的违和表达或腔调……',
    isWarning: true,
  },
];

const PIPELINE_STEPS = [
  { key: '清洗与切块', label: '01 清洗与切块', threshold: 10 },
  { key: '本地文体学计算', label: '02 本地计算', threshold: 25 },
  { key: 'Map 并发提炼', label: '03 Map 提炼', threshold: 75 },
  { key: 'Reduce 规则合成', label: '04 Reduce 合成', threshold: 100 },
];

function getFunctionWordCategory(word: string): string {
  if ((FUNCTION_WORD_GROUPS.structuralParticles as readonly string[]).includes(word)) {
    return '结构助词';
  }
  if ((FUNCTION_WORD_GROUPS.conjunctionsAndAdverbs as readonly string[]).includes(word)) {
    return '转折递进';
  }
  return '句末语气';
}

export const ProfilerView: React.FC<ProfilerViewProps> = ({
  modelSelection,
  editingProfile,
  onClearEditingProfile,
  onSaveProfile,
  onSetActiveAndGoStudio,
  onLocalProfilePreview,
}) => {
  const [profileName, setProfileName] = useState<string>('');
  const [authorHint, setAuthorHint] = useState<string>('');
  const [rawText, setRawText] = useState<string>('');
  const [uploadedDocs, setUploadedDocs] = useState<UploadedDoc[]>([]);
  const [activeSampleId, setActiveSampleId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [analysis, setAnalysis] = useState<LocalAnalysisResult | null>(null);
  const [lastAnalyzedText, setLastAnalyzedText] = useState<string>('');
  const [selectedChunkIdx, setSelectedChunkIdx] = useState<number>(0);

  // Stage 2: Pipeline & Collaborative Editor state
  const [compiledProfile, setCompiledProfile] = useState<StyleProfile | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [progress, setProgress] = useState<PipelineProgressState | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [activeSceneTab, setActiveSceneTab] = useState<'all' | SceneType>('all');
  const [newRuleDrafts, setNewRuleDrafts] = useState<Record<RuleListKey, string>>({
    rhythmAndSyntax: '',
    imageryAndSensory: '',
    lexiconStyle: '',
    dialogueStyle: '',
    antiPatterns: '',
  });
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Load profile from Library when user clicks "载入工坊编辑"
  useEffect(() => {
    if (!editingProfile) return;
    setProfileName(editingProfile.name);
    setAuthorHint(editingProfile.authorHint ?? '');
    setCompiledProfile(editingProfile);
    setAnalysis({
      profileName: editingProfile.name,
      analyzedAt: new Date(editingProfile.updatedAt).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }),
      metrics: editingProfile.quantitative,
      cleanedChars: editingProfile.quantitative.totalChars,
      totalChunks: 0,
      sampledChunks: [],
    });
    setActiveSceneTab('all');
    setExtractError(null);
    setProgress(null);
    setSavedNotice(null);
  }, [editingProfile]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const liveCharCount = useMemo(() => rawText.replace(/\s+/g, '').length, [rawText]);
  const liveParaCount = useMemo(
    () =>
      rawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean).length,
    [rawText],
  );

  const isDirty = analysis !== null && rawText.length > 0 && rawText !== lastAnalyzedText && !editingProfile;

  const handleLoadSample = (sample: SampleCorpusItem) => {
    onClearEditingProfile?.();
    setProfileName(sample.profileName);
    setAuthorHint(sample.sourceNote);
    setRawText(sample.text);
    setUploadedDocs([
      {
        name: sample.fileName,
        charCount: sample.text.replace(/\s+/g, '').length,
        content: sample.text,
      },
    ]);
    setActiveSampleId(sample.id);
    setUploadError(null);
    setExtractError(null);
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);
    onClearEditingProfile?.();

    const accepted: File[] = [];
    const rejectedNames: string[] = [];

    for (const file of Array.from(fileList)) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.txt') || lower.endsWith('.md')) {
        accepted.push(file);
      } else {
        rejectedNames.push(file.name);
      }
    }

    if (rejectedNames.length > 0) {
      setUploadError(`已忽略非 .txt / .md 文件：${rejectedNames.join('、')}`);
    }

    if (accepted.length === 0) return;

    try {
      const readDocs: UploadedDoc[] = await Promise.all(
        accepted.map(async (file) => {
          const content = await file.text();
          return {
            name: file.name,
            charCount: content.replace(/\s+/g, '').length,
            content,
          };
        }),
      );

      const baseDocs = activeSampleId ? [] : uploadedDocs;
      const mergedDocs = [...baseDocs, ...readDocs];
      const mergedText = mergedDocs.map((d) => d.content.trim()).filter(Boolean).join('\n\n');

      setUploadedDocs(mergedDocs);
      setRawText(mergedText);
      setActiveSampleId(null);

      if (!profileName.trim() || activeSampleId) {
        const firstBaseName = readDocs[0].name.replace(/\.(txt|md)$/i, '');
        setProfileName(
          mergedDocs.length > 1 ? `${firstBaseName} 等 ${mergedDocs.length} 篇` : firstBaseName,
        );
      }
    } catch {
      setUploadError('读取本地文件失败，请确认文件采用 UTF-8 编码。');
    }
  };

  const handleRemoveDoc = (index: number) => {
    const nextDocs = uploadedDocs.filter((_, i) => i !== index);
    setUploadedDocs(nextDocs);
    if (nextDocs.length === 0) {
      setRawText('');
      setActiveSampleId(null);
    } else {
      setRawText(nextDocs.map((d) => d.content.trim()).join('\n\n'));
    }
  };

  const handleClearAll = () => {
    onClearEditingProfile?.();
    setRawText('');
    setUploadedDocs([]);
    setActiveSampleId(null);
    setProfileName('');
    setAuthorHint('');
    setUploadError(null);
    setExtractError(null);
  };

  const runLocalAnalysis = (overrideText?: string, overrideName?: string) => {
    const targetText = overrideText ?? rawText;
    if (!targetText.trim()) return;

    onClearEditingProfile?.();
    const effectiveName = (overrideName ?? profileName).trim() || '未命名语料样本';
    const { cleanedText, chunks } = cleanAndChunkText(targetText);
    const metrics = analyzeStylometry(cleanedText || targetText);
    const sampledChunks = stratifiedSampleChunksWithMeta(chunks, 10);

    setAnalysis({
      profileName: effectiveName,
      analyzedAt: new Date().toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      metrics,
      cleanedChars: cleanedText.replace(/\s+/g, '').length,
      totalChunks: chunks.length,
      sampledChunks,
    });
    setLastAnalyzedText(targetText);
    setSelectedChunkIdx(0);
    setExtractError(null);
    onLocalProfilePreview?.(effectiveName);
  };

  const handleStartFullExtraction = async () => {
    if (!rawText.trim() || isExtracting) return;

    onClearEditingProfile?.();
    setExtractError(null);
    setSavedNotice(null);
    setIsExtracting(true);

    const effectiveName = profileName.trim() || '未命名文风资产';
    const docNames =
      uploadedDocs.length > 0 ? uploadedDocs.map((d) => d.name) : ['直接粘贴语料'];

    // Update local quantitative view immediately so user gets instant visual feedback
    const { cleanedText, chunks } = cleanAndChunkText(rawText);
    const previewMetrics = analyzeStylometry(cleanedText || rawText);
    const sampledMeta = stratifiedSampleChunksWithMeta(chunks, 10);
    setAnalysis({
      profileName: effectiveName,
      analyzedAt: new Date().toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      metrics: previewMetrics,
      cleanedChars: cleanedText.replace(/\s+/g, '').length,
      totalChunks: chunks.length,
      sampledChunks: sampledMeta,
    });
    setLastAnalyzedText(rawText);
    setSelectedChunkIdx(0);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const profile = await buildStyleProfileFromText({
        name: effectiveName,
        authorHint: authorHint.trim() || undefined,
        rawText,
        sourceDocNames: docNames,
        useProModel: modelSelection.mode === 'pro',
        modelId: modelSelection.modelId,
        signal: controller.signal,
        onProgress: (stage, percent, detail) => {
          setProgress({ stage, percent, detail });
        },
      });

      setCompiledProfile(profile);
      setActiveSceneTab('all');
      onLocalProfilePreview?.(profile.name);
    } catch (err) {
      const isAborted =
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError');
      if (isAborted) {
        setExtractError('已手动中止本次文风提炼任务。');
      } else {
        setExtractError(err instanceof Error ? err.message : '提炼过程发生未知错误，请稍后重试。');
      }
    } finally {
      setIsExtracting(false);
      abortControllerRef.current = null;
    }
  };

  const handleAbortExtraction = () => {
    abortControllerRef.current?.abort();
  };

  const handleQuickStartSample = (sample: SampleCorpusItem) => {
    handleLoadSample(sample);
    runLocalAnalysis(sample.text, sample.profileName);
  };

  // Collaborative editor mutation helpers
  const updateProfileField = (updater: (prev: StyleProfile) => StyleProfile) => {
    setCompiledProfile((prev) => (prev ? updater(prev) : prev));
    setSavedNotice(null);
  };

  const updateQualitativeText = (field: 'styleSummary' | 'narrativeVoice', value: string) => {
    updateProfileField((prev) => ({
      ...prev,
      qualitative: {
        ...prev.qualitative,
        [field]: value,
      },
    }));
  };

  const updateRuleItem = (key: RuleListKey, index: number, value: string) => {
    updateProfileField((prev) => {
      const nextList = [...prev.qualitative[key]];
      nextList[index] = value;
      return {
        ...prev,
        qualitative: {
          ...prev.qualitative,
          [key]: nextList,
        },
      };
    });
  };

  const deleteRuleItem = (key: RuleListKey, index: number) => {
    updateProfileField((prev) => ({
      ...prev,
      qualitative: {
        ...prev.qualitative,
        [key]: prev.qualitative[key].filter((_, i) => i !== index),
      },
    }));
  };

  const addRuleItem = (key: RuleListKey) => {
    const draft = newRuleDrafts[key].trim();
    if (!draft) return;
    updateProfileField((prev) => ({
      ...prev,
      qualitative: {
        ...prev.qualitative,
        [key]: [...prev.qualitative[key], draft],
      },
    }));
    setNewRuleDrafts((prev) => ({ ...prev, [key]: '' }));
  };

  const deleteExemplar = (id: string) => {
    updateProfileField((prev) => ({
      ...prev,
      exemplars: prev.exemplars.filter((ex) => ex.id !== id),
    }));
  };

  const buildCleanedProfileForPersistence = (): StyleProfile | null => {
    if (!compiledProfile) return null;
    const cleanList = (arr: string[]) => arr.map((s) => s.trim()).filter(Boolean);
    const cleanedQual: QualitativeRules = {
      styleSummary: compiledProfile.qualitative.styleSummary.trim(),
      narrativeVoice: compiledProfile.qualitative.narrativeVoice.trim(),
      rhythmAndSyntax: cleanList(compiledProfile.qualitative.rhythmAndSyntax),
      imageryAndSensory: cleanList(compiledProfile.qualitative.imageryAndSensory),
      lexiconStyle: cleanList(compiledProfile.qualitative.lexiconStyle),
      dialogueStyle: cleanList(compiledProfile.qualitative.dialogueStyle),
      antiPatterns: cleanList(compiledProfile.qualitative.antiPatterns),
    };
    return {
      ...compiledProfile,
      name: profileName.trim() || compiledProfile.name || '未命名文风资产',
      authorHint: authorHint.trim() || undefined,
      qualitative: cleanedQual,
      updatedAt: new Date().toISOString(),
    };
  };

  const handleSaveToLibrary = () => {
    const ready = buildCleanedProfileForPersistence();
    if (!ready) return;
    setCompiledProfile(ready);
    onSaveProfile(ready);
    setSavedNotice(
      `已保存至资产库（${new Date().toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })}）`,
    );
  };

  const handleExportJson = () => {
    const ready = buildCleanedProfileForPersistence();
    if (!ready) return;
    exportProfileToJson(ready);
  };

  const handleSetTargetAndGoStudio = () => {
    const ready = buildCleanedProfileForPersistence();
    if (!ready) return;
    setCompiledProfile(ready);
    onSetActiveAndGoStudio(ready);
  };

  const topFunctionWords = useMemo(() => {
    if (!analysis) return [];
    const entries = Object.entries(analysis.metrics.functionWordFreq)
      .filter(([, freq]) => freq > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);
    const maxFreq = entries.length > 0 ? entries[0][1] : 1;
    return entries.map(([word, freq]) => ({
      word,
      freq,
      pct: Math.max(8, Math.round((freq / maxFreq) * 100)),
      category: getFunctionWordCategory(word),
    }));
  }, [analysis]);

  const significantZCount = useMemo(() => {
    if (!analysis) return 0;
    return Object.values(analysis.metrics.zScores).filter((z) => Math.abs(z) >= 1.2).length;
  }, [analysis]);

  const activeChunk =
    analysis && analysis.sampledChunks.length > 0
      ? analysis.sampledChunks[Math.min(selectedChunkIdx, analysis.sampledChunks.length - 1)]
      : null;

  const filteredExemplars = useMemo(() => {
    if (!compiledProfile) return [];
    if (activeSceneTab === 'all') return compiledProfile.exemplars;
    return compiledProfile.exemplars.filter((ex) => ex.sceneType === activeSceneTab);
  }, [compiledProfile, activeSceneTab]);

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-7">
      {/* Editorial Section Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-[#E7E5E4]">
        <div>
          <p className="text-xs font-medium tracking-wider text-[#78716C] mb-1.5">
            工作区一 · 定量文体测绘与 Map-Reduce 质性提炼
          </p>
          <h1 className="text-2xl font-serif font-semibold text-[#1C1917] tracking-tight">
            文风提炼工坊
          </h1>
        </div>
        <div className="text-xs text-[#57534E] flex flex-wrap items-center gap-2">
          <span>14 维现代汉语基准</span>
          <span aria-hidden="true">·</span>
          <span>Map-Reduce 结构化提炼</span>
          <span aria-hidden="true">·</span>
          <span>当前合成模型：{modelSelection.modelId}</span>
        </div>
      </div>

      {/* Loaded-from-library banner */}
      {editingProfile && (
        <div className="mt-5 px-4 py-3 bg-white border border-[#E7E5E4] rounded-md flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-[#44403C]">
            <BookOpen className="w-4 h-4 text-[#1E3A5F] shrink-0" />
            <span>
              正在编辑资产库中的 <strong className="text-[#1C1917]">{editingProfile.name}</strong>
              ，可直接修改右侧质性规则与原文范例后点击保存更新。
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              onClearEditingProfile?.();
              setCompiledProfile(null);
              setAnalysis(null);
            }}
            className="text-[#78716C] hover:text-[#1C1917] transition-colors cursor-pointer whitespace-nowrap"
          >
            退出编辑并新建
          </button>
        </div>
      )}

      {/* 12-Column Split Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-7 mt-7 items-start">
        {/* LEFT COLUMN: Corpus Input & Upload (5 cols) */}
        <section className="xl:col-span-5 bg-white border border-[#E7E5E4] rounded-lg p-6 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#1C1917]">语料采集与预处理</h2>
            {rawText.length > 0 && !isExtracting && (
              <button
                type="button"
                onClick={handleClearAll}
                className="inline-flex items-center gap-1 text-xs text-[#78716C] hover:text-[#B42318] transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                清空输入
              </button>
            )}
          </div>

          {/* Asset Name & Author Hint */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="profile-name"
                className="block text-xs font-medium text-[#44403C] mb-1.5"
              >
                文风资产名称
              </label>
              <input
                id="profile-name"
                type="text"
                value={profileName}
                onChange={(e) => {
                  const val = e.target.value;
                  setProfileName(val);
                  if (compiledProfile) {
                    setCompiledProfile({ ...compiledProfile, name: val });
                    setSavedNotice(null);
                  }
                }}
                placeholder="例：鲁迅 · 冷峻白话"
                className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E7E5E4] rounded-md text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#B42318] focus:bg-white transition-colors"
              />
            </div>
            <div>
              <label
                htmlFor="author-hint"
                className="block text-xs font-medium text-[#44403C] mb-1.5"
              >
                出处或作者备注（选填）
              </label>
              <input
                id="author-hint"
                type="text"
                value={authorHint}
                onChange={(e) => {
                  const val = e.target.value;
                  setAuthorHint(val);
                  if (compiledProfile) {
                    setCompiledProfile({ ...compiledProfile, authorHint: val });
                    setSavedNotice(null);
                  }
                }}
                placeholder="例：公版小说节选 / 译本章节"
                className="w-full px-3 py-2 text-sm bg-[#FAF8F5] border border-[#E7E5E4] rounded-md text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#B42318] focus:bg-white transition-colors"
              />
            </div>
          </div>

          {/* One-Click Sample Corpus Switcher */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-[#44403C]">一键填入示例语料</span>
              <span className="text-[11px] text-[#78716C]">三组反差风格，便于对比雷达图</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {SAMPLE_CORPORA.map((sample) => {
                const isSelected = activeSampleId === sample.id;
                return (
                  <button
                    key={sample.id}
                    type="button"
                    disabled={isExtracting}
                    onClick={() => handleLoadSample(sample)}
                    className={`px-2.5 py-2 text-xs font-medium rounded-md border text-center transition-colors cursor-pointer whitespace-nowrap truncate disabled:opacity-50 ${
                      isSelected
                        ? 'border-[#B42318] bg-[#B42318]/5 text-[#B42318]'
                        : 'border-[#E7E5E4] bg-[#FAF8F5] text-[#44403C] hover:border-[#D6D3D1] hover:text-[#1C1917]'
                    }`}
                    title={sample.sourceNote}
                  >
                    {sample.label}
                  </button>
                );
              })}
            </div>
            {activeSampleId && (
              <p className="mt-1.5 text-[11px] text-[#78716C]">
                {SAMPLE_CORPORA.find((s) => s.id === activeSampleId)?.sourceNote}
              </p>
            )}
          </div>

          {/* Multi-file Drag & Drop Upload Zone */}
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,text/plain,text/markdown"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />
            <div
              role="button"
              tabIndex={0}
              onClick={() => !isExtracting && fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (!isExtracting && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (!isExtracting) setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (!isExtracting) void handleFilesSelected(e.dataTransfer.files);
              }}
              className={`border border-dashed rounded-md px-4 py-4 text-center transition-colors cursor-pointer ${
                isDragging
                  ? 'border-[#B42318] bg-[#B42318]/5'
                  : 'border-[#D6D3D1] bg-[#FAF8F5]/70 hover:border-[#A8A29E] hover:bg-[#FAF8F5]'
              }`}
            >
              <Upload className="w-4 h-4 text-[#78716C] mx-auto mb-1.5" />
              <p className="text-xs font-medium text-[#1C1917]">
                拖放或点击上传多个 <span className="font-mono">.txt</span> /{' '}
                <span className="font-mono">.md</span> 语料文件
              </p>
              <p className="text-[11px] text-[#78716C] mt-1">
                支持直接拖入本地小说章节（如《哈利·波特》或托尔金作品章节）合并提炼
              </p>
            </div>

            {uploadError && (
              <p className="mt-2 text-xs text-[#B42318] flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                {uploadError}
              </p>
            )}

            {uploadedDocs.length > 0 && (
              <div className="mt-2.5 divide-y divide-[#F0EEEB] border border-[#E7E5E4] rounded-md bg-[#FAF8F5]/60">
                {uploadedDocs.map((doc, idx) => (
                  <div
                    key={`${doc.name}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-3.5 h-3.5 text-[#78716C] shrink-0" />
                      <span className="truncate text-[#1C1917]">{doc.name}</span>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="font-mono tabular-figure text-[11px] text-[#78716C]">
                        {doc.charCount.toLocaleString()} 字
                      </span>
                      <button
                        type="button"
                        disabled={isExtracting}
                        onClick={() => handleRemoveDoc(idx)}
                        className="text-[#A8A29E] hover:text-[#B42318] transition-colors cursor-pointer disabled:opacity-40"
                        aria-label={`移除 ${doc.name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Literary Serif Paste Textarea */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="corpus-textarea" className="text-xs font-medium text-[#44403C]">
                文学语料正文
              </label>
              <div className="text-xs text-[#78716C] tabular-figure font-mono">
                {liveCharCount.toLocaleString()} 字 · {liveParaCount} 段
              </div>
            </div>
            <textarea
              id="corpus-textarea"
              value={rawText}
              disabled={isExtracting}
              onChange={(e) => {
                setRawText(e.target.value);
                if (activeSampleId) setActiveSampleId(null);
              }}
              rows={12}
              placeholder="在此粘贴中文文学语料，或点击上方按钮一键载入示例文本 / 拖放本地 .txt 小说章节……"
              className="w-full px-4 py-3.5 text-[15px] literary-prose bg-[#FAF8F5] border border-[#E7E5E4] rounded-md text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#B42318] focus:bg-white transition-colors resize-y disabled:opacity-60"
            />

            {/* Gentle Word Count Guidance */}
            <div className="mt-2 min-h-[20px]">
              {liveCharCount > 0 && liveCharCount < 1500 && (
                <p className="text-xs text-[#9A3412] flex items-start gap-1.5 leading-relaxed">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    当前有效字数为 {liveCharCount.toLocaleString()} 字（少于建议的 1,500
                    字），仍可运行提炼，但低频虚词与 MATTR 指标可能存在抽样波动。
                  </span>
                </p>
              )}
              {liveCharCount >= 1500 && (
                <p className="text-xs text-[#57534E] flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
                  <span>语料字数充足，已达到稳定文体指纹与 Map-Reduce 提炼要求。</span>
                </p>
              )}
            </div>
          </div>

          {/* Primary + Secondary Action Buttons */}
          <div className="pt-1 space-y-2.5">
            {!isExtracting ? (
              <>
                <button
                  type="button"
                  disabled={liveCharCount === 0}
                  onClick={() => void handleStartFullExtraction()}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#B42318] hover:bg-[#912018] disabled:bg-[#D6D3D1] disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-4 h-4" />
                  开始提取并编译完整文风资产
                </button>
                <button
                  type="button"
                  disabled={liveCharCount === 0}
                  onClick={() => runLocalAnalysis()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-[#44403C] bg-[#FAF8F5] hover:bg-[#F0EEEB] border border-[#E7E5E4] disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  仅跑本地统计（免 Token）
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleAbortExtraction}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-[#B42318] bg-[#B42318]/5 hover:bg-[#B42318]/10 border border-[#B42318]/30 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                中止提炼任务
              </button>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN: Progress + Quantitative Dashboard + Collaborative Editor (7 cols) */}
        <section className="xl:col-span-7 space-y-6">
          {/* 4-Step Visual Pipeline Progress Bar */}
          {(isExtracting || progress) && (
            <div className="bg-white border border-[#E7E5E4] rounded-lg p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {isExtracting ? (
                    <Loader2 className="w-4 h-4 text-[#B42318] animate-spin shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
                  )}
                  <span className="text-sm font-semibold text-[#1C1917]">
                    {isExtracting ? `正在编译文风资产 · ${progress?.stage ?? '初始化'}` : '文风资产编译完成'}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs font-mono tabular-figure font-semibold text-[#1C1917]">
                    {progress?.percent ?? 0}%
                  </span>
                  {isExtracting && (
                    <button
                      type="button"
                      onClick={handleAbortExtraction}
                      className="text-xs text-[#B42318] hover:underline cursor-pointer whitespace-nowrap"
                    >
                      中止任务
                    </button>
                  )}
                </div>
              </div>

              {/* Continuous progress bar */}
              <div className="h-1.5 w-full bg-[#F0EEEB] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#B42318] transition-all duration-300 ease-out"
                  style={{ width: `${progress?.percent ?? 0}%` }}
                />
              </div>

              {/* 4 Steps Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                {PIPELINE_STEPS.map((step) => {
                  const pct = progress?.percent ?? 0;
                  const done = pct >= step.threshold;
                  const active = isExtracting && progress?.stage === step.key;
                  return (
                    <div
                      key={step.key}
                      className={`px-2.5 py-1.5 rounded border text-xs transition-colors ${
                        active
                          ? 'border-[#B42318] bg-[#B42318]/5 text-[#B42318] font-medium'
                          : done
                            ? 'border-[#E7E5E4] bg-[#FAF8F5] text-[#1C1917]'
                            : 'border-[#F0EEEB] text-[#A8A29E]'
                      }`}
                    >
                      {step.label}
                    </div>
                  );
                })}
              </div>

              {progress?.detail && (
                <p className="text-xs text-[#57534E] leading-relaxed">{progress.detail}</p>
              )}
            </div>
          )}

          {/* Extraction Error Notice */}
          {extractError && (
            <div className="bg-white border border-[#B42318]/40 rounded-lg p-4 flex items-start gap-3">
              <AlertCircle className="w-4 h-4 text-[#B42318] shrink-0 mt-0.5" />
              <div className="text-xs text-[#1C1917] space-y-1 flex-1">
                <p className="font-semibold text-[#B42318]">文风提炼未能完成</p>
                <p className="text-[#57534E] leading-relaxed">{extractError}</p>
              </div>
              <button
                type="button"
                onClick={() => setExtractError(null)}
                className="text-[#A8A29E] hover:text-[#1C1917] cursor-pointer"
                aria-label="关闭错误提示"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {!analysis ? (
            /* Refined Empty State */
            <div className="bg-white border border-[#E7E5E4] rounded-lg p-10 text-center">
              <div className="w-11 h-11 rounded-md border border-[#E7E5E4] bg-[#FAF8F5] flex items-center justify-center mx-auto mb-4">
                <BarChart3 className="w-5 h-5 text-[#B42318]" />
              </div>
              <h2 className="text-lg font-serif font-semibold text-[#1C1917]">
                等待测绘文体指纹与质性法则
              </h2>
              <p className="text-sm text-[#57534E] max-w-md mx-auto mt-2 leading-relaxed">
                在左侧填入文学语料或拖入本地小说章节，可先“仅跑本地统计”查看 14 维定量指纹，或直接点击“开始提取并编译完整文风资产”生成可编辑的质性法则与分场景范例。
              </p>

              <div className="mt-6 pt-6 border-t border-[#F0EEEB] max-w-lg mx-auto">
                <p className="text-xs text-[#78716C] mb-3">快速载入一组示例查看本地文体指纹：</p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  {SAMPLE_CORPORA.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => handleQuickStartSample(sample)}
                      className="px-3.5 py-2 text-xs font-medium text-[#1C1917] bg-[#FAF8F5] hover:bg-[#F5F2EC] border border-[#E7E5E4] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                    >
                      载入并统计：{sample.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Dashboard Summary Strip & 6 Key Metric Cards */}
              <div className="bg-white border border-[#E7E5E4] rounded-lg p-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[#F0EEEB]">
                  <div>
                    <h2 className="text-base font-serif font-semibold text-[#1C1917]">
                      {analysis.profileName} · 量化文体指纹
                    </h2>
                    <div className="text-xs text-[#78716C] mt-1 flex flex-wrap items-center gap-2 tabular-figure">
                      <span>有效字数 {analysis.metrics.totalChars.toLocaleString()}</span>
                      <span aria-hidden="true">·</span>
                      <span>整句 {analysis.metrics.sentenceCount} 句</span>
                      <span aria-hidden="true">·</span>
                      <span>显著偏离项 {significantZCount} / 14</span>
                      <span aria-hidden="true">·</span>
                      <span>测算时间 {analysis.analyzedAt}</span>
                    </div>
                  </div>
                  {isDirty && (
                    <span className="text-xs font-medium text-[#9A3412] whitespace-nowrap">
                      左侧文本已修改，可重新测算
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 md:grid-cols-3 gap-x-6 gap-y-5 pt-5">
                  <MetricTile
                    label="整句平均字数"
                    value={`${analysis.metrics.sentenceLenMean.toFixed(1)}`}
                    unit="字"
                    sub={`波动标准差 ±${analysis.metrics.sentenceLenStd.toFixed(1)} · 基准 ${CHINESE_LITERARY_BASELINE.sentenceLenMean.mean}`}
                    z={analysis.metrics.zScores.sentenceLenMean}
                  />
                  <MetricTile
                    label="意合分句长度"
                    value={`${analysis.metrics.clauseLenMean.toFixed(1)}`}
                    unit="字"
                    sub={`基准 ${CHINESE_LITERARY_BASELINE.clauseLenMean.mean} ± ${CHINESE_LITERARY_BASELINE.clauseLenMean.std}`}
                    z={analysis.metrics.zScores.clauseLenMean}
                  />
                  <MetricTile
                    label="词汇丰富度 (MATTR)"
                    value={analysis.metrics.mattr.toFixed(3)}
                    sub={`窗口 W=100 · 基准 ${CHINESE_LITERARY_BASELINE.mattr.mean}`}
                    z={analysis.metrics.zScores.mattr}
                  />
                  <MetricTile
                    label="对话篇幅占比"
                    value={`${(analysis.metrics.dialogueRatio * 100).toFixed(1)}`}
                    unit="%"
                    sub={`引号内对白 · 基准 ${(CHINESE_LITERARY_BASELINE.dialogueRatio.mean * 100).toFixed(0)}%`}
                    z={analysis.metrics.zScores.dialogueRatio}
                  />
                  <MetricTile
                    label="文言成分密度"
                    value={analysis.metrics.archaicWordPer1k.toFixed(1)}
                    unit="/千字"
                    sub={`单音节词 ${(analysis.metrics.monosyllabicWordRatio * 100).toFixed(1)}%`}
                    z={analysis.metrics.zScores.archaicWordPer1k}
                  />
                  <MetricTile
                    label="四字格密度"
                    value={analysis.metrics.fourCharIdiomPer1k.toFixed(1)}
                    unit="/千字"
                    sub={`破折 ${analysis.metrics.punctuationPer1k.dash.toFixed(1)} · 省略 ${analysis.metrics.punctuationPer1k.ellipsis.toFixed(1)}`}
                    z={analysis.metrics.zScores.fourCharIdiomPer1k}
                  />
                </div>
              </div>

              {/* Charts Grid: 6-Axis Radar + 14-Dim Z-Score Bar */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 bg-white border border-[#E7E5E4] rounded-lg p-5">
                  <div className="mb-2">
                    <h3 className="text-sm font-semibold text-[#1C1917]">六维文风轮廓</h3>
                    <p className="text-[11px] text-[#78716C] mt-0.5">
                      虚线 50 为现代汉语文学基准线，向外延伸表示显著偏高
                    </p>
                  </div>
                  <StyleRadarChart
                    primary={{ name: analysis.profileName, metrics: analysis.metrics }}
                    height={300}
                  />
                </div>

                <div className="lg:col-span-7 bg-white border border-[#E7E5E4] rounded-lg p-5">
                  <div className="mb-2">
                    <h3 className="text-sm font-semibold text-[#1C1917]">
                      14 维 Z-score 偏离度分布
                    </h3>
                    <p className="text-[11px] text-[#78716C] mt-0.5">
                      朱砂红为高于基准，黛青为低于基准；虚线标示 ±1.2σ 显著阈值
                    </p>
                  </div>
                  <ZScoreBarChart metrics={analysis.metrics} height={365} />
                </div>
              </div>

              {/* Top 12 Function Words Ranked Grid */}
              <div className="bg-white border border-[#E7E5E4] rounded-lg p-6">
                <div className="flex items-baseline justify-between gap-2 mb-4">
                  <h3 className="text-sm font-semibold text-[#1C1917]">
                    Top 12 高频核心虚词分布
                  </h3>
                  <span className="text-[11px] text-[#78716C]">
                    统计单位：每千字出现频次（基于中文词边界切分）
                  </span>
                </div>

                {topFunctionWords.length === 0 ? (
                  <p className="text-xs text-[#78716C] py-4">
                    当前文本中未检测到内置虚词表中的词汇。
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-5 gap-y-4">
                    {topFunctionWords.map((item, rank) => (
                      <div key={item.word} className="space-y-1.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-[11px] font-mono text-[#A8A29E] tabular-figure">
                              {String(rank + 1).padStart(2, '0')}
                            </span>
                            <span className="text-base font-serif font-semibold text-[#1C1917]">
                              {item.word}
                            </span>
                          </div>
                          <span className="text-xs font-mono tabular-figure text-[#44403C]">
                            {item.freq.toFixed(1)}
                          </span>
                        </div>
                        <div className="h-1 w-full bg-[#F0EEEB] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#B42318]/80 rounded-full"
                            style={{ width: `${item.pct}%` }}
                          />
                        </div>
                        <div className="text-[11px] text-[#78716C]">{item.category}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Chunking & Stratified Sampling Preview (shown when local chunks available) */}
              {analysis.sampledChunks.length > 0 && activeChunk && (
                <div className="bg-white border border-[#E7E5E4] rounded-lg p-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[#F0EEEB]">
                    <div className="flex items-center gap-2">
                      <Layers className="w-4 h-4 text-[#1E3A5F]" />
                      <h3 className="text-sm font-semibold text-[#1C1917]">
                        文本切块与分层抽样预览
                      </h3>
                    </div>
                    <div className="text-xs text-[#57534E] tabular-figure">
                      清洗后 {analysis.cleanedChars.toLocaleString()} 字 · 共 {analysis.totalChunks}{' '}
                      块 · 抽样 {analysis.sampledChunks.length} 块
                    </div>
                  </div>

                  <div className="mt-4 space-y-3.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {analysis.sampledChunks.map((chunk, i) => {
                        const isActive = i === selectedChunkIdx;
                        return (
                          <button
                            key={chunk.index}
                            type="button"
                            onClick={() => setSelectedChunkIdx(i)}
                            className={`px-2.5 py-1.5 text-xs rounded-md border transition-colors cursor-pointer whitespace-nowrap tabular-figure ${
                              isActive
                                ? 'bg-[#1C1917] text-white border-[#1C1917]'
                                : 'bg-[#FAF8F5] text-[#44403C] border-[#E7E5E4] hover:border-[#D6D3D1]'
                            }`}
                          >
                            块 #{chunk.index + 1} · {chunk.reason}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#57534E] tabular-figure">
                      <span>抽样依据：{activeChunk.reason}</span>
                      <span aria-hidden="true">·</span>
                      <span>字数：{activeChunk.charCount.toLocaleString()} 字</span>
                      <span aria-hidden="true">·</span>
                      <span>对话占比：{(activeChunk.dialogueRatio * 100).toFixed(1)}%</span>
                      <span aria-hidden="true">·</span>
                      <span>句长标准差：{activeChunk.sentenceLenStd.toFixed(1)} 字</span>
                    </div>

                    <div className="bg-[#FAF8F5] border border-[#E7E5E4] rounded-md p-4 max-h-48 overflow-y-auto literary-prose text-sm text-[#292524] whitespace-pre-wrap">
                      {activeChunk.text}
                    </div>
                  </div>
                </div>
              )}

              {/* STAGE 2: HUMAN-IN-THE-LOOP COLLABORATIVE EDITOR */}
              {compiledProfile ? (
                <div className="space-y-6">
                  {/* 1. Qualitative Rules Editor */}
                  <div className="bg-white border border-[#E7E5E4] rounded-lg p-6 space-y-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[#F0EEEB]">
                      <div>
                        <p className="text-[11px] font-medium text-[#78716C]">
                          人机协同审校 · 所有修改将直接编译进仿写指令
                        </p>
                        <h3 className="text-base font-serif font-semibold text-[#1C1917] mt-0.5">
                          质性写作法则编辑器
                        </h3>
                      </div>
                      <span className="text-xs text-[#78716C] tabular-figure">
                        来源语料：{compiledProfile.sourceDocNames.join('、')}
                      </span>
                    </div>

                    {/* styleSummary & narrativeVoice */}
                    <div className="grid grid-cols-1 gap-4">
                      <div>
                        <label
                          htmlFor="qual-summary"
                          className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                        >
                          核心文风总纲（Style Summary）
                        </label>
                        <textarea
                          id="qual-summary"
                          rows={3}
                          value={compiledProfile.qualitative.styleSummary}
                          onChange={(e) => updateQualitativeText('styleSummary', e.target.value)}
                          className="w-full px-3.5 py-2.5 text-sm leading-relaxed bg-[#FAF8F5] border border-[#E7E5E4] rounded-md text-[#1C1917] focus:outline-none focus:border-[#B42318] focus:bg-white transition-colors"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="qual-voice"
                          className="block text-xs font-semibold text-[#1C1917] mb-1.5"
                        >
                          叙事视角与声音（Narrative Voice）
                        </label>
                        <textarea
                          id="qual-voice"
                          rows={2}
                          value={compiledProfile.qualitative.narrativeVoice}
                          onChange={(e) => updateQualitativeText('narrativeVoice', e.target.value)}
                          className="w-full px-3.5 py-2.5 text-sm leading-relaxed bg-[#FAF8F5] border border-[#E7E5E4] rounded-md text-[#1C1917] focus:outline-none focus:border-[#B42318] focus:bg-white transition-colors"
                        />
                      </div>
                    </div>

                    {/* 5 Editable List Rule Groups */}
                    <div className="space-y-6 pt-2">
                      {RULE_LIST_SECTIONS.map((sec) => {
                        const items = compiledProfile.qualitative[sec.key];
                        return (
                          <div
                            key={sec.key}
                            className="pt-5 border-t border-[#F0EEEB] space-y-2.5"
                          >
                            <div className="flex items-center justify-between">
                              <h4
                                className={`text-xs font-semibold ${
                                  sec.isWarning ? 'text-[#B42318]' : 'text-[#1C1917]'
                                }`}
                              >
                                {sec.title}
                              </h4>
                              <span className="text-[11px] text-[#78716C] tabular-figure">
                                {items.length} 条规则
                              </span>
                            </div>

                            {items.length === 0 ? (
                              <p className="text-xs text-[#A8A29E] py-1">暂无条目，可在下方新增。</p>
                            ) : (
                              <ul className="space-y-2">
                                {items.map((ruleText, idx) => (
                                  <li key={`${sec.key}-${idx}`} className="flex items-start gap-2">
                                    <span className="text-[11px] font-mono text-[#A8A29E] tabular-figure pt-2 w-5 shrink-0">
                                      {String(idx + 1).padStart(2, '0')}
                                    </span>
                                    <input
                                      type="text"
                                      value={ruleText}
                                      onChange={(e) => updateRuleItem(sec.key, idx, e.target.value)}
                                      className="flex-1 px-3 py-1.5 text-xs leading-relaxed bg-[#FAF8F5] border border-[#E7E5E4] rounded-md text-[#1C1917] focus:outline-none focus:border-[#B42318] focus:bg-white transition-colors"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => deleteRuleItem(sec.key, idx)}
                                      className="p-1.5 text-[#A8A29E] hover:text-[#B42318] transition-colors cursor-pointer shrink-0"
                                      aria-label="删除此条规则"
                                      title="删除此条规则"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}

                            {/* Add new rule inline */}
                            <div className="flex items-center gap-2 pt-1 pl-7">
                              <input
                                type="text"
                                value={newRuleDrafts[sec.key]}
                                onChange={(e) =>
                                  setNewRuleDrafts((prev) => ({
                                    ...prev,
                                    [sec.key]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    addRuleItem(sec.key);
                                  }
                                }}
                                placeholder={sec.placeholder}
                                className="flex-1 px-3 py-1.5 text-xs bg-white border border-dashed border-[#D6D3D1] rounded-md text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#B42318] focus:border-solid transition-colors"
                              />
                              <button
                                type="button"
                                disabled={!newRuleDrafts[sec.key].trim()}
                                onClick={() => addRuleItem(sec.key)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-[#44403C] bg-[#FAF8F5] hover:bg-[#F0EEEB] border border-[#E7E5E4] disabled:opacity-40 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                新增
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Scene Exemplar Drawer */}
                  <div className="bg-white border border-[#E7E5E4] rounded-lg p-6 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[#F0EEEB]">
                      <div>
                        <h3 className="text-base font-serif font-semibold text-[#1C1917]">
                          分场景原文范例抽屉
                        </h3>
                        <p className="text-[11px] text-[#78716C] mt-0.5">
                          截取自原语料的代表性片段，第 3 阶段将按场景动态检索注入仿写提示词
                        </p>
                      </div>
                      <span className="text-xs text-[#57534E] tabular-figure">
                        共保留 {compiledProfile.exemplars.length} 条范例
                      </span>
                    </div>

                    {/* Scene Filter Tabs */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {SCENE_TABS.map((tab) => {
                        const count =
                          tab.key === 'all'
                            ? compiledProfile.exemplars.length
                            : compiledProfile.exemplars.filter((ex) => ex.sceneType === tab.key)
                                .length;
                        const isActive = activeSceneTab === tab.key;
                        return (
                          <button
                            key={tab.key}
                            type="button"
                            onClick={() => setActiveSceneTab(tab.key)}
                            className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap tabular-figure ${
                              isActive
                                ? 'bg-[#1C1917] text-white border-[#1C1917]'
                                : 'bg-[#FAF8F5] text-[#44403C] border-[#E7E5E4] hover:border-[#D6D3D1]'
                            }`}
                          >
                            {tab.label} ({count})
                          </button>
                        );
                      })}
                    </div>

                    {filteredExemplars.length === 0 ? (
                      <p className="text-xs text-[#78716C] py-6 text-center">
                        当前场景分类下暂无原文范例。
                      </p>
                    ) : (
                      <div className="divide-y divide-[#F0EEEB]">
                        {filteredExemplars.map((ex, i) => (
                          <article key={ex.id} className="py-4 first:pt-1 last:pb-0 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                                <span className="font-mono text-[#A8A29E] tabular-figure">
                                  #{String(i + 1).padStart(2, '0')}
                                </span>
                                <span className="font-semibold text-[#1E3A5F]">
                                  {SCENE_LABEL_MAP[ex.sceneType]}
                                </span>
                                {ex.keywords.length > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[#78716C]">
                                      {ex.keywords.join(' / ')}
                                    </span>
                                  </>
                                )}
                                <span aria-hidden="true">·</span>
                                <span className="font-mono text-[11px] text-[#78716C] tabular-figure">
                                  {ex.text.replace(/\s+/g, '').length} 字
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => deleteExemplar(ex.id)}
                                className="inline-flex items-center gap-1 text-xs text-[#78716C] hover:text-[#B42318] transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                删除
                              </button>
                            </div>

                            <blockquote className="bg-[#FAF8F5] border border-[#E7E5E4] rounded-md px-4 py-3 text-sm literary-prose text-[#1C1917] whitespace-pre-wrap">
                              {ex.text}
                            </blockquote>

                            <p className="text-xs text-[#57534E] leading-relaxed">
                              <span className="font-medium text-[#44403C]">入选理由：</span>
                              {ex.whyRepresentative}
                            </p>
                          </article>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 3. Persistent Action Bar */}
                  <div className="bg-white border border-[#E7E5E4] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="text-xs text-[#57534E]">
                      {savedNotice ? (
                        <span className="inline-flex items-center gap-1.5 text-[#15803D] font-medium">
                          <Check className="w-4 h-4" />
                          {savedNotice}
                        </span>
                      ) : (
                        <span>审校完成后请保存至本地资产库或导出为便携 JSON 文件。</span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleSaveToLibrary}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#1C1917] bg-[#FAF8F5] hover:bg-[#F0EEEB] border border-[#E7E5E4] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" />
                        保存 / 更新至资产库
                      </button>

                      <button
                        type="button"
                        onClick={handleExportJson}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#1C1917] bg-[#FAF8F5] hover:bg-[#F0EEEB] border border-[#E7E5E4] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        导出 .json 资产包
                      </button>

                      <button
                        type="button"
                        onClick={handleSetTargetAndGoStudio}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#B42318] hover:bg-[#912018] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                      >
                        设为当前目标并前往仿写工作台
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                !isExtracting && (
                  <div className="bg-[#FAF8F5] border border-dashed border-[#D6D3D1] rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-[#1C1917]">
                        尚未编译 AI 质性规则与原文范例
                      </h3>
                      <p className="text-xs text-[#57534E] leading-relaxed">
                        当前展示为免 Token 本地定量指纹。点击左侧或此处按钮即可启动 4 步 Map-Reduce
                        流水线，生成完整可编辑的质性法则并保存至资产库。
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={liveCharCount === 0}
                      onClick={() => void handleStartFullExtraction()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#B42318] hover:bg-[#912018] disabled:bg-[#D6D3D1] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      开始 AI 提炼编译
                    </button>
                  </div>
                )
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};

interface MetricTileProps {
  label: string;
  value: string;
  unit?: string;
  sub: string;
  z: number;
}

const MetricTile: React.FC<MetricTileProps> = ({ label, value, unit, sub, z }) => {
  const zSign = z >= 0 ? '+' : '';
  const isSignificant = Math.abs(z) >= 1.2;
  const zColor = isSignificant
    ? z >= 0
      ? 'text-[#B42318]'
      : 'text-[#1E3A5F]'
    : 'text-[#78716C]';

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-[#57534E]">{label}</span>
        <span className={`text-[11px] font-mono tabular-figure font-medium ${zColor}`}>
          {zSign}
          {z.toFixed(2)}σ
        </span>
      </div>
      <div className="flex items-baseline gap-1">
        <span className="text-2xl font-mono font-semibold text-[#1C1917] tabular-figure tracking-tight">
          {value}
        </span>
        {unit && <span className="text-xs text-[#78716C]">{unit}</span>}
      </div>
      <p className="text-[11px] text-[#78716C] tabular-figure truncate" title={sub}>
        {sub}
      </p>
    </div>
  );
};
