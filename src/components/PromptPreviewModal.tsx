import React, { useEffect, useState } from 'react';
import { BookOpen, Check, Copy, Sliders, Terminal, X } from 'lucide-react';
import type { SceneExemplar, SceneType, StyleIntensity } from '../types/stylometry';

interface PromptPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  profileName: string;
  detectedScene: SceneType;
  intensity: StyleIntensity;
  translatedRules: string[];
  usedExemplars: SceneExemplar[];
  systemPrompt: string;
}

const SCENE_LABELS: Record<SceneType, string> = {
  narration: '叙述推进',
  dialogue: '人物对话',
  scenery: '景物环境',
  psychology: '心理活动',
  action: '动作描写',
};

const INTENSITY_LABELS: Record<StyleIntensity, string> = {
  light: '轻度润色',
  standard: '标准迁移（意群重构）',
  deep: '深度仿写',
};

export const PromptPreviewModal: React.FC<PromptPreviewModalProps> = ({
  isOpen,
  onClose,
  profileName,
  detectedScene,
  intensity,
  translatedRules,
  usedExemplars,
  systemPrompt,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(systemPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback copy if clipboard blocked
      const area = document.createElement('textarea');
      area.value = systemPrompt;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1917]/45 backdrop-blur-[2px] p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prompt-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] bg-[#FAF8F5] border border-[#E7E5E4] rounded-lg shadow-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-white px-6 py-4 border-b border-[#E7E5E4] flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2
              id="prompt-modal-title"
              className="text-base font-serif font-semibold text-[#1C1917]"
            >
              透明提示词编译器预览
            </h2>
            <div className="text-xs text-[#78716C] mt-0.5 flex flex-wrap items-center gap-2">
              <span>目标资产：{profileName}</span>
              <span aria-hidden="true">·</span>
              <span>判定主导场景：{SCENE_LABELS[detectedScene]}</span>
              <span aria-hidden="true">·</span>
              <span>强度：{INTENSITY_LABELS[intensity]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#B42318] hover:bg-[#912018] rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? '已复制 System Prompt' : '一键复制完整 Prompt'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-[#78716C] hover:text-[#1C1917] rounded-md cursor-pointer"
              aria-label="关闭弹窗"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* 1. Auto-Translated Z-score Rules */}
          <section className="bg-white border border-[#E7E5E4] rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#1C1917] flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-[#B42318]" />
                自动转译的 Z-score 定量硬约束（|Z| ≥ 1.2）
              </h3>
              <span className="text-[11px] text-[#78716C] tabular-figure">
                共 {translatedRules.length} 条指令
              </span>
            </div>
            <ul className="space-y-2 text-xs text-[#44403C] leading-relaxed">
              {translatedRules.map((rule, idx) => (
                <li key={idx} className="flex items-baseline gap-2">
                  <span className="font-mono text-[11px] text-[#A8A29E] tabular-figure shrink-0">
                    {String(idx + 1).padStart(2, '0')}.
                  </span>
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* 2. Retrieved Scene Exemplars */}
          <section className="bg-white border border-[#E7E5E4] rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#1C1917] flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-[#1E3A5F]" />
                动态检索命中的原文范例（Bigram 重合 + 关键词 + 同场景加权）
              </h3>
              <span className="text-[11px] text-[#78716C] tabular-figure">
                命中 {usedExemplars.length} 条
              </span>
            </div>

            {usedExemplars.length === 0 ? (
              <p className="text-xs text-[#78716C]">
                当前资产未包含原文范例，系统将纯依据定量约束与质性规则执行仿写。
              </p>
            ) : (
              <div className="divide-y divide-[#F0EEEB]">
                {usedExemplars.map((ex, i) => (
                  <div key={ex.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#57534E]">
                      <span className="font-mono text-[#A8A29E]">#{i + 1}</span>
                      <span className="font-semibold text-[#1E3A5F]">
                        {SCENE_LABELS[ex.sceneType]}
                      </span>
                      {ex.keywords.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{ex.keywords.join(' / ')}</span>
                        </>
                      )}
                    </div>
                    <p className="text-xs literary-prose text-[#292524] bg-[#FAF8F5] border border-[#E7E5E4] rounded px-3 py-2 whitespace-pre-wrap">
                      {ex.text}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 3. Complete Compiled System Prompt */}
          <section className="bg-white border border-[#E7E5E4] rounded-lg p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#1C1917] flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5 text-[#57534E]" />
                完整编译后的 System Prompt（可直接复制至其他模型测试）
              </h3>
              <span className="text-[11px] font-mono text-[#78716C] tabular-figure">
                {systemPrompt.length.toLocaleString()} 字符
              </span>
            </div>
            <pre className="bg-[#FAF8F5] border border-[#E7E5E4] rounded-md p-4 text-xs text-[#292524] whitespace-pre-wrap break-words leading-relaxed font-mono max-h-80 overflow-y-auto">
              {systemPrompt}
            </pre>
          </section>
        </div>
      </div>
    </div>
  );
};
