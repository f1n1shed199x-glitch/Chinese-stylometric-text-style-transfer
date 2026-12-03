import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Download,
  GitCompare,
  Library,
  Pencil,
  Target,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { computeBurrowsDelta } from '../engine/stylometryEngine';
import { exportProfileToJson, importProfileFromJson } from '../services/storageService';
import type { QuantitativeMetrics, StyleProfile } from '../types/stylometry';
import { StyleRadarChart } from './StyleRadarChart';

interface ProfileLibraryViewProps {
  profiles: StyleProfile[];
  activeProfileId: string | null;
  onSelectTarget: (id: string) => void;
  onEditInProfiler: (profile: StyleProfile) => void;
  onImportProfile: (profile: StyleProfile) => void;
  onDeleteProfile: (id: string) => void;
  onGoProfiler: () => void;
}

interface CompareRowSpec {
  label: string;
  unit: string;
  getValue: (m: QuantitativeMetrics) => number;
  format: (v: number) => string;
  formatDiff: (diff: number) => string;
}

const COMPARE_ROWS: CompareRowSpec[] = [
  {
    label: '整句平均字数',
    unit: '字',
    getValue: (m) => m.sentenceLenMean,
    format: (v) => `${v.toFixed(1)} 字`,
    formatDiff: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}`,
  },
  {
    label: '意合分句长度',
    unit: '字',
    getValue: (m) => m.clauseLenMean,
    format: (v) => `${v.toFixed(1)} 字`,
    formatDiff: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}`,
  },
  {
    label: '词汇丰富度 (MATTR)',
    unit: '',
    getValue: (m) => m.mattr,
    format: (v) => v.toFixed(3),
    formatDiff: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(3)}`,
  },
  {
    label: '对话篇幅占比',
    unit: '%',
    getValue: (m) => m.dialogueRatio * 100,
    format: (v) => `${v.toFixed(1)}%`,
    formatDiff: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}%`,
  },
  {
    label: '文言成分密度',
    unit: '/千字',
    getValue: (m) => m.archaicWordPer1k,
    format: (v) => `${v.toFixed(1)} /千字`,
    formatDiff: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}`,
  },
  {
    label: '四字格密度',
    unit: '/千字',
    getValue: (m) => m.fourCharIdiomPer1k,
    format: (v) => `${v.toFixed(1)} /千字`,
    formatDiff: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}`,
  },
  {
    label: '破折号密度',
    unit: '/千字',
    getValue: (m) => m.punctuationPer1k.dash,
    format: (v) => `${v.toFixed(1)} /千字`,
    formatDiff: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}`,
  },
  {
    label: '“的”字密度',
    unit: '/千字',
    getValue: (m) => m.functionWordFreq['的'] ?? 0,
    format: (v) => `${v.toFixed(1)} /千字`,
    formatDiff: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}`,
  },
  {
    label: '“了”字密度',
    unit: '/千字',
    getValue: (m) => m.functionWordFreq['了'] ?? 0,
    format: (v) => `${v.toFixed(1)} /千字`,
    formatDiff: (d) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}`,
  },
];

function getTopFunctionWords(metrics: QuantitativeMetrics, count = 5): string[] {
  return Object.entries(metrics.functionWordFreq)
    .filter(([, freq]) => freq > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([word]) => word);
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function describeDeltaDistance(delta: number): string {
  if (delta < 0.65) return '文风高度接近';
  if (delta < 1.25) return '存在中度文体差异';
  return '文风反差鲜明';
}

export const ProfileLibraryView: React.FC<ProfileLibraryViewProps> = ({
  profiles,
  activeProfileId,
  onSelectTarget,
  onEditInProfiler,
  onImportProfile,
  onDeleteProfile,
  onGoProfiler,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isComparing, setIsComparing] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Keep selectedIds synced with existing profiles
  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => profiles.some((p) => p.id === id)),
    [selectedIds, profiles],
  );

  const comparePair = useMemo(() => {
    if (validSelectedIds.length !== 2) return null;
    const p1 = profiles.find((p) => p.id === validSelectedIds[0]);
    const p2 = profiles.find((p) => p.id === validSelectedIds[1]);
    if (!p1 || !p2) return null;
    return [p1, p2] as const;
  }, [validSelectedIds, profiles]);

  const toggleSelect = (id: string) => {
    setNotice(null);
    if (validSelectedIds.includes(id)) {
      const next = validSelectedIds.filter((item) => item !== id);
      setSelectedIds(next);
      if (next.length < 2) setIsComparing(false);
      return;
    }
    if (validSelectedIds.length >= 2) {
      setNotice({
        type: 'error',
        text: '双文风对比最多勾选 2 份资产，请先取消勾选其中一份。',
      });
      return;
    }
    setSelectedIds([...validSelectedIds, id]);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const imported = importProfileFromJson(text);
      onImportProfile(imported);
      setNotice({
        type: 'success',
        text: `已成功导入文风资产「${imported.name}」（含 ${imported.exemplars.length} 条原文范例）。`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : '导入 JSON 资产失败。',
      });
    }
  };

  const handleConfirmDelete = (id: string) => {
    onDeleteProfile(id);
    setConfirmDeleteId(null);
    setSelectedIds((prev) => prev.filter((item) => item !== id));
    if (validSelectedIds.includes(id)) {
      setIsComparing(false);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-7 space-y-6">
      {/* Header & Top Action Bar */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-[#E7E5E4]">
        <div>
          <p className="text-xs font-medium tracking-wider text-[#78716C] mb-1.5">
            工作区三 · 本地持久化资产与双文风对比
          </p>
          <h1 className="text-2xl font-serif font-semibold text-[#1C1917] tracking-tight">
            文风资产库
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-[#78716C] tabular-figure">
            已保存 {profiles.length} 份资产
          </span>

          {validSelectedIds.length === 1 && (
            <span className="text-xs text-[#57534E]">
              再勾选 1 份资产即可开启双文风叠加对比
            </span>
          )}

          {validSelectedIds.length === 2 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsComparing((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <GitCompare className="w-3.5 h-3.5" />
                {isComparing ? '收起双文风对比面板' : '对比已选的 2 个文风'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedIds([]);
                  setIsComparing(false);
                }}
                className="text-xs text-[#78716C] hover:text-[#1C1917] cursor-pointer whitespace-nowrap"
              >
                清空勾选
              </button>
            </div>
          )}

          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => void handleImportFile(e)}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#1C1917] bg-white hover:bg-[#FAF8F5] border border-[#E7E5E4] rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            导入本地 .json 资产包
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {notice && (
        <div
          className={`px-4 py-3 rounded-md border text-xs flex items-center justify-between gap-3 bg-white ${
            notice.type === 'error'
              ? 'border-[#B42318]/40 text-[#B42318]'
              : 'border-[#E7E5E4] text-[#15803D]'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[#A8A29E] hover:text-[#1C1917] cursor-pointer"
            aria-label="关闭通知"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Dual-Style Comparison Panel */}
      {isComparing && comparePair && (
        <section className="bg-white border border-[#E7E5E4] rounded-lg p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#F0EEEB]">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-sm font-serif font-semibold">
                <span className="text-[#B42318]">{comparePair[0].name}</span>
                <span className="text-xs font-sans font-normal text-[#A8A29E]">VS</span>
                <span className="text-[#1E3A5F]">{comparePair[1].name}</span>
              </div>
              {(() => {
                const delta = computeBurrowsDelta(
                  comparePair[0].quantitative,
                  comparePair[1].quantitative,
                );
                return (
                  <p className="text-xs text-[#57534E] tabular-figure">
                    14 维 Burrows&apos; Delta 距离：
                    <strong className="font-mono text-[#1C1917] mx-1">{delta.toFixed(3)}</strong>·{' '}
                    {describeDeltaDistance(delta)}
                  </p>
                );
              })()}
            </div>
            <button
              type="button"
              onClick={() => setIsComparing(false)}
              className="inline-flex items-center gap-1 text-xs text-[#78716C] hover:text-[#1C1917] cursor-pointer self-start sm:self-auto"
            >
              <X className="w-4 h-4" />
              收起对比
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            {/* Dual Radar Chart */}
            <div className="lg:col-span-5">
              <StyleRadarChart
                primary={{ name: comparePair[0].name, metrics: comparePair[0].quantitative }}
                secondary={{ name: comparePair[1].name, metrics: comparePair[1].quantitative }}
                height={340}
              />
            </div>

            {/* Side-by-Side Quantitative Table */}
            <div className="lg:col-span-7 overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E7E5E4] text-[#78716C]">
                    <th className="py-2.5 pr-4 text-left font-medium">文体维度</th>
                    <th className="py-2.5 px-3 text-right font-semibold text-[#B42318]">
                      {comparePair[0].name}
                    </th>
                    <th className="py-2.5 px-3 text-right font-semibold text-[#1E3A5F]">
                      {comparePair[1].name}
                    </th>
                    <th className="py-2.5 pl-3 text-right font-medium">差值 (A - B)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EEEB] tabular-figure">
                  {COMPARE_ROWS.map((row) => {
                    const valA = row.getValue(comparePair[0].quantitative);
                    const valB = row.getValue(comparePair[1].quantitative);
                    const diff = valA - valB;
                    return (
                      <tr key={row.label} className="hover:bg-[#FAF8F5]/70">
                        <td className="py-2.5 pr-4 text-[#44403C] font-medium">{row.label}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#1C1917]">
                          {row.format(valA)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#1C1917]">
                          {row.format(valB)}
                        </td>
                        <td
                          className={`py-2.5 pl-3 text-right font-mono ${
                            Math.abs(diff) < 0.001
                              ? 'text-[#A8A29E]'
                              : diff > 0
                                ? 'text-[#B42318]'
                                : 'text-[#1E3A5F]'
                          }`}
                        >
                          {row.formatDiff(diff)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Profile Cards Grid or Empty State */}
      {profiles.length === 0 ? (
        <div className="bg-white border border-[#E7E5E4] rounded-lg p-12 text-center max-w-2xl mx-auto">
          <div className="w-11 h-11 rounded-md bg-[#FAF8F5] border border-[#E7E5E4] flex items-center justify-center mx-auto mb-4">
            <Library className="w-5 h-5 text-[#1E3A5F]" />
          </div>
          <h2 className="text-lg font-serif font-semibold text-[#1C1917]">
            文风资产库尚为空白
          </h2>
          <p className="text-sm text-[#57534E] mt-2 leading-relaxed">
            前往「文风提炼工坊」编译你的第一份文学文风资产，或直接导入本地已有的{' '}
            <span className="font-mono">.mowen.json</span> 资产包。
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onGoProfiler}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#B42318] hover:bg-[#912018] rounded-md transition-colors cursor-pointer"
            >
              前往文风提炼工坊
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#1C1917] bg-[#FAF8F5] hover:bg-[#F0EEEB] border border-[#E7E5E4] rounded-md transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              导入 .json 资产包
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {profiles.map((profile) => {
            const isActive = profile.id === activeProfileId;
            const isChecked = validSelectedIds.includes(profile.id);
            const topFw = getTopFunctionWords(profile.quantitative, 5);

            return (
              <article
                key={profile.id}
                className={`bg-white rounded-lg border p-5 flex flex-col justify-between gap-4 transition-colors ${
                  isChecked
                    ? 'border-[#1E3A5F]'
                    : isActive
                      ? 'border-[#B42318]/60'
                      : 'border-[#E7E5E4]'
                }`}
              >
                <div className="space-y-3">
                  {/* Top Row: Checkbox + Title + Active Text */}
                  <div className="flex items-start justify-between gap-3">
                    <label className="flex items-start gap-2.5 cursor-pointer min-w-0">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSelect(profile.id)}
                        className="mt-1 w-4 h-4 rounded border-[#D6D3D1] accent-[#1E3A5F] cursor-pointer shrink-0"
                        aria-label={`勾选对比 ${profile.name}`}
                      />
                      <div className="min-w-0">
                        <h2 className="text-base font-serif font-semibold text-[#1C1917] leading-snug truncate">
                          {profile.name}
                        </h2>
                        <div className="text-[11px] text-[#78716C] mt-0.5 flex flex-wrap items-center gap-1.5 tabular-figure">
                          <span>{profile.quantitative.totalChars.toLocaleString()} 字</span>
                          <span aria-hidden="true">·</span>
                          <span>{profile.exemplars.length} 条范例</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDateTime(profile.updatedAt)}</span>
                        </div>
                      </div>
                    </label>

                    {isActive && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B42318] whitespace-nowrap shrink-0">
                        <Check className="w-3.5 h-3.5" />
                        当前目标
                      </span>
                    )}
                  </div>

                  {/* Style Summary */}
                  <p className="text-xs text-[#44403C] leading-relaxed line-clamp-3 literary-prose">
                    {profile.qualitative.styleSummary || '（暂无文风总纲，可载入工坊补充编辑）'}
                  </p>

                  {/* Key Metrics & Top 5 Function Words (unboxed editorial typography) */}
                  <div className="pt-2 border-t border-[#F0EEEB] space-y-1.5 text-[11px] text-[#57534E] tabular-figure">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>句均 {profile.quantitative.sentenceLenMean.toFixed(1)} 字</span>
                      <span>MATTR {profile.quantitative.mattr.toFixed(3)}</span>
                      <span>对话 {(profile.quantitative.dialogueRatio * 100).toFixed(0)}%</span>
                      <span>文言 {profile.quantitative.archaicWordPer1k.toFixed(1)}/千字</span>
                    </div>
                    {topFw.length > 0 && (
                      <div className="text-[#78716C]">
                        特色虚词：
                        <span className="font-serif text-[#1C1917] ml-1">
                          {topFw.join(' · ')}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Actions */}
                <div className="pt-3 border-t border-[#F0EEEB] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectTarget(profile.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        isActive
                          ? 'text-[#B42318] bg-[#B42318]/5'
                          : 'text-white bg-[#B42318] hover:bg-[#912018]'
                      }`}
                    >
                      <Target className="w-3.5 h-3.5" />
                      {isActive ? '已设为目标' : '设为仿写目标'}
                    </button>

                    <button
                      type="button"
                      onClick={() => onEditInProfiler(profile)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#44403C] bg-[#FAF8F5] hover:bg-[#F0EEEB] border border-[#E7E5E4] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      载入编辑
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => exportProfileToJson(profile)}
                      className="p-1.5 text-[#57534E] hover:text-[#1C1917] transition-colors cursor-pointer"
                      title="导出 JSON"
                      aria-label={`导出 ${profile.name} 为 JSON`}
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>

                    {confirmDeleteId === profile.id ? (
                      <div className="flex items-center gap-1.5 text-xs">
                        <button
                          type="button"
                          onClick={() => handleConfirmDelete(profile.id)}
                          className="text-[#B42318] font-medium hover:underline cursor-pointer whitespace-nowrap"
                        >
                          确认删除
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="text-[#78716C] hover:text-[#1C1917] cursor-pointer whitespace-nowrap"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(profile.id)}
                        className="p-1.5 text-[#78716C] hover:text-[#B42318] transition-colors cursor-pointer"
                        title="删除资产"
                        aria-label={`删除 ${profile.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
