import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookMarked,
  Check,
  ChevronDown,
  Feather,
  SlidersHorizontal,
} from 'lucide-react';
import {
  DEFAULT_MODEL_SELECTION,
  MODEL_PRESETS,
  RETIRED_MODELS,
  type ActiveModelSelection,
} from './config/models';
import { ProfileLibraryView } from './components/ProfileLibraryView';
import { ProfilerView } from './components/ProfilerView';
import { deleteProfile, getProfiles, saveProfile } from './services/storageService';
import type { StyleProfile } from './types/stylometry';

type WorkspaceTab = 'profiler' | 'studio' | 'library';

const MODEL_STORAGE_KEY = 'mowen_model_selection_v1';
const ACTIVE_PROFILE_KEY = 'mowen_active_profile_id_v1';

function loadSavedModelSelection(): ActiveModelSelection {
  try {
    const raw = window.localStorage.getItem(MODEL_STORAGE_KEY);
    if (!raw) return DEFAULT_MODEL_SELECTION;
    const parsed = JSON.parse(raw) as Partial<ActiveModelSelection>;
    if (parsed && typeof parsed.modelId === 'string' && parsed.modelId.trim()) {
      const id = parsed.modelId.trim();
      if (RETIRED_MODELS.has(id)) {
        return DEFAULT_MODEL_SELECTION;
      }
      return {
        mode: parsed.mode === 'pro' || parsed.mode === 'custom' ? parsed.mode : 'fast',
        modelId: id,
      };
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_MODEL_SELECTION;
}

function loadInitialActiveProfileId(initialProfiles: StyleProfile[]): string | null {
  try {
    const saved = window.localStorage.getItem(ACTIVE_PROFILE_KEY);
    if (saved && initialProfiles.some((p) => p.id === saved)) {
      return saved;
    }
  } catch {
    // ignore
  }
  return initialProfiles.length > 0 ? initialProfiles[0].id : null;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('profiler');
  const [profiles, setProfiles] = useState<StyleProfile[]>(() => getProfiles());
  const [activeProfileId, setActiveProfileId] = useState<string | null>(() =>
    loadInitialActiveProfileId(getProfiles()),
  );
  const [editingProfile, setEditingProfile] = useState<StyleProfile | null>(null);
  const [previewProfileName, setPreviewProfileName] = useState<string | null>(null);

  const [modelSelection, setModelSelection] = useState<ActiveModelSelection>(() =>
    loadSavedModelSelection(),
  );
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState(
    modelSelection.mode === 'custom' ? modelSelection.modelId : '',
  );
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODEL_STORAGE_KEY, JSON.stringify(modelSelection));
    } catch {
      // ignore storage errors
    }
  }, [modelSelection]);

  useEffect(() => {
    try {
      if (activeProfileId) {
        window.localStorage.setItem(ACTIVE_PROFILE_KEY, activeProfileId);
      } else {
        window.localStorage.removeItem(ACTIVE_PROFILE_KEY);
      }
    } catch {
      // ignore
    }
  }, [activeProfileId]);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setModelMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? null;
  const activeProfileDisplay = activeProfile?.name ?? previewProfileName ?? '尚未保存资产';

  const currentModelShortLabel = (() => {
    const preset = MODEL_PRESETS.find((p) => p.id === modelSelection.modelId);
    if (preset) return preset.shortLabel;
    return modelSelection.modelId;
  })();

  const handleApplyCustomModel = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customModelDraft.trim();
    if (!trimmed) return;
    setModelSelection({ mode: 'custom', modelId: trimmed });
    setModelMenuOpen(false);
  };

  // Global profile CRUD handlers synced across ProfilerView & ProfileLibraryView
  const handleSaveProfile = (profile: StyleProfile) => {
    const updatedList = saveProfile(profile);
    setProfiles(updatedList);
    if (!activeProfileId) {
      setActiveProfileId(profile.id);
    }
    if (editingProfile?.id === profile.id) {
      setEditingProfile(profile);
    }
  };

  const handleSetActiveAndGoStudio = (profile: StyleProfile) => {
    const updatedList = saveProfile(profile);
    setProfiles(updatedList);
    setActiveProfileId(profile.id);
    setActiveTab('studio');
  };

  const handleImportProfile = (profile: StyleProfile) => {
    const updatedList = saveProfile(profile);
    setProfiles(updatedList);
    if (!activeProfileId) {
      setActiveProfileId(profile.id);
    }
  };

  const handleDeleteProfile = (id: string) => {
    const updatedList = deleteProfile(id);
    setProfiles(updatedList);
    if (activeProfileId === id) {
      setActiveProfileId(updatedList.length > 0 ? updatedList[0].id : null);
    }
    if (editingProfile?.id === id) {
      setEditingProfile(null);
    }
  };

  const handleEditInProfiler = (profile: StyleProfile) => {
    setEditingProfile(profile);
    setActiveTab('profiler');
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#1C1917] flex flex-col">
      {/* Top Editorial Navigation Bar (Single-Row 3-Zone Layout) */}
      <header className="sticky top-0 z-30 bg-[#FAF8F5]/95 backdrop-blur-sm border-b border-[#E7E5E4]">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('profiler')}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="w-7 h-7 rounded-[4px] bg-[#B42318] text-[#FAF8F5] font-serif font-bold text-sm flex items-center justify-center tracking-tight">
              墨
            </span>
            <span className="font-serif font-semibold text-lg tracking-tight text-[#1C1917]">
              墨纹 <span className="font-sans text-xs font-medium text-[#78716C] ml-0.5">MoWen</span>
            </span>
          </button>

          {/* Zone 2: Three Workspace Navigation Tabs */}
          <nav
            aria-label="主工作区导航"
            className="flex items-center gap-7 h-full overflow-x-auto"
          >
            <NavTabButton
              active={activeTab === 'profiler'}
              label="文风提炼工坊"
              onClick={() => setActiveTab('profiler')}
            />
            <NavTabButton
              active={activeTab === 'studio'}
              label="受控仿写工作台"
              onClick={() => setActiveTab('studio')}
            />
            <NavTabButton
              active={activeTab === 'library'}
              label={`文风资产库 (${profiles.length})`}
              onClick={() => setActiveTab('library')}
            />
          </nav>

          {/* Zone 3: Active Asset & Customizable Model Selector */}
          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('library')}
              className="hidden lg:flex items-center gap-1.5 text-xs text-[#57534E] hover:text-[#1C1917] max-w-[200px] cursor-pointer transition-colors"
              title={`当前激活资产：${activeProfileDisplay}（点击前往资产库切换）`}
            >
              <span className="text-[#A8A29E] shrink-0">当前资产</span>
              <span aria-hidden="true" className="text-[#D6D3D1]">
                /
              </span>
              <span className="font-medium text-[#1C1917] truncate">
                {activeProfileDisplay}
              </span>
            </button>

            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setModelMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-[#1C1917] bg-white border border-[#E7E5E4] hover:border-[#D6D3D1] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                aria-expanded={modelMenuOpen}
                aria-haspopup="menu"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#1E3A5F]" />
                <span className="max-w-[120px] truncate">{currentModelShortLabel}</span>
                <ChevronDown className="w-3.5 h-3.5 text-[#78716C]" />
              </button>

              {modelMenuOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-[#E7E5E4] rounded-lg shadow-md p-3.5 z-50 space-y-3">
                  <div className="pb-2 border-b border-[#F0EEEB]">
                    <p className="text-xs font-semibold text-[#1C1917]">全局生成模型配置</p>
                    <p className="text-[11px] text-[#78716C] mt-0.5">
                      默认使用 Flash Lite（高额度），可切换 Hydrogen 精写或自定义模型 ID
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    {MODEL_PRESETS.map((preset) => {
                      const isSelected = modelSelection.modelId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setModelSelection({ mode: preset.mode, modelId: preset.id });
                            setModelMenuOpen(false);
                          }}
                          className={`w-full text-left px-3 py-2 rounded-md border transition-colors cursor-pointer ${
                            isSelected
                              ? 'border-[#B42318] bg-[#B42318]/5'
                              : 'border-transparent hover:bg-[#FAF8F5]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-[#1C1917]">
                              {preset.label}
                            </span>
                            {isSelected && <Check className="w-3.5 h-3.5 text-[#B42318]" />}
                          </div>
                          <p className="text-[11px] text-[#78716C] mt-0.5 leading-snug">
                            {preset.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  <form
                    onSubmit={handleApplyCustomModel}
                    className="pt-2 border-t border-[#F0EEEB] space-y-2"
                  >
                    <label
                      htmlFor="custom-model-input"
                      className="block text-[11px] font-medium text-[#57534E]"
                    >
                      自定义模型 ID
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="custom-model-input"
                        type="text"
                        value={customModelDraft}
                        onChange={(e) => setCustomModelDraft(e.target.value)}
                        placeholder="例：gemini-3.1-flash-lite"
                        className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-[#FAF8F5] border border-[#E7E5E4] rounded-md text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#B42318]"
                      />
                      <button
                        type="submit"
                        disabled={!customModelDraft.trim()}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-[#1C1917] hover:bg-[#292524] disabled:bg-[#D6D3D1] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                      >
                        应用
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1">
        {activeTab === 'profiler' && (
          <ProfilerView
            modelSelection={modelSelection}
            editingProfile={editingProfile}
            onClearEditingProfile={() => setEditingProfile(null)}
            onSaveProfile={handleSaveProfile}
            onSetActiveAndGoStudio={handleSetActiveAndGoStudio}
            onLocalProfilePreview={(name) => setPreviewProfileName(name)}
          />
        )}

        {activeTab === 'studio' && (
          <StudioStage3Placeholder
            activeProfile={activeProfile}
            onGoProfiler={() => setActiveTab('profiler')}
            onGoLibrary={() => setActiveTab('library')}
          />
        )}

        {activeTab === 'library' && (
          <ProfileLibraryView
            profiles={profiles}
            activeProfileId={activeProfileId}
            onSelectTarget={(id) => setActiveProfileId(id)}
            onEditInProfiler={handleEditInProfiler}
            onImportProfile={handleImportProfile}
            onDeleteProfile={handleDeleteProfile}
            onGoProfiler={() => setActiveTab('profiler')}
          />
        )}
      </main>
    </div>
  );
}

interface NavTabButtonProps {
  active: boolean;
  label: string;
  onClick: () => void;
}

const NavTabButton: React.FC<NavTabButtonProps> = ({ active, label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`relative h-full inline-flex items-center text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
      active ? 'text-[#1C1917]' : 'text-[#78716C] hover:text-[#1C1917]'
    }`}
  >
    {label}
    {active && (
      <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#B42318]" aria-hidden="true" />
    )}
  </button>
);

interface StudioStage3PlaceholderProps {
  activeProfile: StyleProfile | null;
  onGoProfiler: () => void;
  onGoLibrary: () => void;
}

const StudioStage3Placeholder: React.FC<StudioStage3PlaceholderProps> = ({
  activeProfile,
  onGoProfiler,
  onGoLibrary,
}) => (
  <div className="max-w-3xl mx-auto px-6 py-14">
    <div className="bg-white border border-[#E7E5E4] rounded-lg p-8 md:p-10 space-y-6">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-md bg-[#FAF8F5] border border-[#E7E5E4] flex items-center justify-center shrink-0">
          <Feather className="w-5 h-5 text-[#B42318]" />
        </div>
        <div>
          <p className="text-xs font-medium text-[#78716C]">
            第 3 阶段上线 · 意群级受控仿写与闭环精修
          </p>
          <h1 className="text-xl font-serif font-semibold text-[#1C1917] mt-0.5">
            受控仿写工作台
          </h1>
        </div>
      </div>

      {activeProfile && (
        <div className="bg-[#FAF8F5] border border-[#E7E5E4] rounded-md p-4 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#78716C]">当前已就绪目标文风资产</span>
            <span className="font-mono text-[#57534E] tabular-figure">
              {activeProfile.exemplars.length} 条场景范例 ·{' '}
              {activeProfile.qualitative.antiPatterns.length} 条禁忌词
            </span>
          </div>
          <p className="text-sm font-serif font-semibold text-[#1C1917]">{activeProfile.name}</p>
          <p className="text-[#57534E] leading-relaxed line-clamp-2">
            {activeProfile.qualitative.styleSummary}
          </p>
        </div>
      )}

      <p className="text-sm text-[#44403C] leading-relaxed">
        本工作区将在第 3 阶段完整接入提示词编译器、场景范例检索器与 Critic-Refiner
        质检精修闭环。改写将以「意群（语义单元）」为颗粒度重构句法节奏，而非机械逐句直译，并提供意群左右对照与行内差异高亮两种审校模式。
      </p>

      <div className="border-t border-[#F0EEEB] pt-5 space-y-2.5">
        <p className="text-xs font-semibold text-[#1C1917] flex items-center gap-1.5">
          <BookMarked className="w-3.5 h-3.5 text-[#78716C]" />
          第 3 阶段交付能力
        </p>
        <ul className="space-y-2 text-sm text-[#57534E]">
          {[
            'Z-score 显著偏离维度自动转译为中文写作硬约束',
            '三档文风强度（轻度润色 / 标准迁移 / 深度仿写）与 Prompt 透明预览',
            '超 1,200 字自动触发自然段滑动窗口与上段 180 字文气承接',
            'Burrows’ Delta 距离重算 + 语义保真评审 + 最多 2 轮自动定向精修',
          ].map((item, idx) => (
            <li key={idx} className="flex items-baseline gap-2.5">
              <span className="text-xs font-mono text-[#A8A29E] tabular-figure">
                0{idx + 1}.
              </span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="pt-2 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onGoLibrary}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-md transition-colors cursor-pointer"
        >
          前往文风资产库管理与对比
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onGoProfiler}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#1C1917] bg-[#FAF8F5] hover:bg-[#F0EEEB] border border-[#E7E5E4] rounded-md transition-colors cursor-pointer"
        >
          返回文风提炼工坊
        </button>
      </div>
    </div>
  </div>
);
