/*
VS Code webview implementation of PreferencesStore.
VS Code persists view state via acquireVsCodeApi().setState() and language via postMessage,
so this adapter delegates to the existing host state mechanism without duplicating storage.
*/
import type { GlobalPreferences, PreferencesStore } from '../webview/PreferencesStore';
import type { GridHostAdapter } from '../webview/hostAdapter';

export function createVscodePreferencesStore(
  host: Pick<GridHostAdapter, 'getState' | 'setState'>,
): PreferencesStore<GlobalPreferences> {
  return {
    async load(): Promise<Partial<GlobalPreferences> | null> {
      const state = host.getState();
      if (!state) return null;
      const prefs: Partial<GlobalPreferences> = {};
      if (state.theme) prefs.theme = state.theme;
      if (state.density) prefs.density = state.density;
      if (typeof state.alignText === 'boolean') prefs.alignText = state.alignText;
      if (typeof state.collapseText === 'boolean') prefs.collapseText = state.collapseText;
      return prefs;
    },
    async save(prefs: Partial<GlobalPreferences>): Promise<void> {
      const current = host.getState() ?? {};
      host.setState({
        ...current,
        ...(prefs.theme !== undefined ? { theme: prefs.theme } : {}),
        ...(prefs.density !== undefined ? { density: prefs.density } : {}),
        ...(prefs.alignText !== undefined ? { alignText: prefs.alignText } : {}),
        ...(prefs.collapseText !== undefined ? { collapseText: prefs.collapseText } : {}),
      });
    },
  };
}
