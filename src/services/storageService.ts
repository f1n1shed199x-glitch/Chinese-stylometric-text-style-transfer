import type { StyleProfile } from '../types/stylometry';

const STORAGE_KEY = 'mowen_style_profiles_v1';

export function getProfiles(): StyleProfile[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidStyleProfile);
  } catch {
    return [];
  }
}

export function saveProfile(profile: StyleProfile): StyleProfile[] {
  const existing = getProfiles();
  const idx = existing.findIndex((p) => p.id === profile.id);
  const now = new Date().toISOString();
  const updatedProfile: StyleProfile = {
    ...profile,
    createdAt: profile.createdAt || now,
    updatedAt: now,
  };

  let next: StyleProfile[];
  if (idx >= 0) {
    next = [...existing];
    next[idx] = updatedProfile;
  } else {
    next = [updatedProfile, ...existing];
  }

  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function deleteProfile(id: string): StyleProfile[] {
  const existing = getProfiles();
  const next = existing.filter((p) => p.id !== id);
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function exportProfileToJson(profile: StyleProfile): void {
  const json = JSON.stringify(profile, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = profile.name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'style_profile';
  a.href = url;
  a.download = `${safeName}.mowen.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function importProfileFromJson(jsonText: string): StyleProfile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('JSON 格式解析失败，请检查文件是否完整。');
  }

  if (!isValidStyleProfile(parsed)) {
    throw new Error('文件结构不符合“墨纹 MoWen”文风资产规范，缺少必要字段。');
  }

  return parsed;
}

export function isValidStyleProfile(candidate: unknown): candidate is StyleProfile {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Record<string, unknown>;

  if (typeof obj.id !== 'string' || !obj.id.trim()) return false;
  if (typeof obj.name !== 'string' || !obj.name.trim()) return false;
  if (!Array.isArray(obj.sourceDocNames)) return false;

  const q = obj.quantitative as Record<string, unknown> | undefined;
  if (!q || typeof q !== 'object') return false;
  if (typeof q.totalChars !== 'number' || typeof q.mattr !== 'number') return false;
  if (!q.zScores || typeof q.zScores !== 'object') return false;

  const qual = obj.qualitative as Record<string, unknown> | undefined;
  if (!qual || typeof qual !== 'object') return false;
  if (typeof qual.styleSummary !== 'string') return false;

  if (!Array.isArray(obj.exemplars)) return false;

  return true;
}
