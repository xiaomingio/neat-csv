/*
Host-agnostic interface and shared helpers for persisting global plugin preferences.
Each target entry point (VS Code, Orca) injects its own PreferencesStore implementation.
*/
import type { Language } from '../Locale';
import type { GridViewState } from './hostAdapter';
import type { RowDensity } from './measureWidth';

export type GlobalPreferences = {
  language?: Language;
  theme?: 'light' | 'dark';
  density?: RowDensity;
  alignText?: boolean;
  collapseText?: boolean;
};

export interface PreferencesStore<T extends Record<string, unknown> = GlobalPreferences> {
  load(): Promise<Partial<T> | null>;
  save(prefs: Partial<T>): Promise<void>;
}

const VALID_LANGUAGES = new Set<string>(['en', 'zh-CN']);
const VALID_THEMES = new Set<string>(['light', 'dark']);
const VALID_DENSITIES = new Set<string>(['comfortable', 'compact', 'ultra']);

export function sanitizeGlobalPreferences(value: unknown): GlobalPreferences | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const prefs: GlobalPreferences = {};
  if (typeof record.language === 'string' && VALID_LANGUAGES.has(record.language)) {
    prefs.language = record.language as Language;
  }
  if (typeof record.theme === 'string' && VALID_THEMES.has(record.theme)) {
    prefs.theme = record.theme as 'light' | 'dark';
  }
  if (typeof record.density === 'string' && VALID_DENSITIES.has(record.density)) {
    prefs.density = record.density as RowDensity;
  }
  if (typeof record.alignText === 'boolean') prefs.alignText = record.alignText;
  if (typeof record.collapseText === 'boolean') prefs.collapseText = record.collapseText;
  return prefs;
}

export function extractGlobalPreferences(
  state: GridViewState | undefined,
  language?: Language,
): GlobalPreferences {
  const prefs: GlobalPreferences = {};
  if (language && VALID_LANGUAGES.has(language)) prefs.language = language;
  if (state?.theme && VALID_THEMES.has(state.theme)) prefs.theme = state.theme;
  if (state?.density && VALID_DENSITIES.has(state.density)) prefs.density = state.density;
  if (typeof state?.alignText === 'boolean') prefs.alignText = state.alignText;
  if (typeof state?.collapseText === 'boolean') prefs.collapseText = state.collapseText;
  return prefs;
}

export function mergeViewState(
  globalPrefs: GlobalPreferences | null | undefined,
  tabState: GridViewState | undefined,
): GridViewState {
  const merged: GridViewState = tabState ? { ...tabState } : {};
  if (globalPrefs?.theme) merged.theme = globalPrefs.theme;
  if (globalPrefs?.density) merged.density = globalPrefs.density;
  if (typeof globalPrefs?.alignText === 'boolean') merged.alignText = globalPrefs.alignText;
  if (typeof globalPrefs?.collapseText === 'boolean') merged.collapseText = globalPrefs.collapseText;
  return merged;
}

export function preferencesEqual(a: GlobalPreferences, b: GlobalPreferences): boolean {
  return (
    a.language === b.language
    && a.theme === b.theme
    && a.density === b.density
    && a.alignText === b.alignText
    && a.collapseText === b.collapseText
  );
}
