/*
Orca implementation of PreferencesStore backed by window.orca.storage (storage:own capability).
Falls back to localStorage only when orca.storage is unavailable (e.g. standalone browser tests).
*/
import type { GlobalPreferences, PreferencesStore } from '../webview/PreferencesStore';

export interface OrcaStorageLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export interface LocalStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const ORCA_PREFERENCES_KEY = 'neat-csv:preferences';

function resolveOrcaStorage(explicit?: OrcaStorageLike): OrcaStorageLike | undefined {
  if (explicit) return explicit;
  if (typeof globalThis !== 'undefined' && 'orca' in globalThis) {
    const orca = (globalThis as { orca?: { storage?: OrcaStorageLike } }).orca;
    if (orca?.storage && typeof orca.storage.get === 'function' && typeof orca.storage.set === 'function') {
      return orca.storage;
    }
  }
  return undefined;
}

function resolveLocalStorage(explicit?: LocalStorageLike): LocalStorageLike | undefined {
  if (explicit) return explicit;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Accessing localStorage can throw in restricted sandboxes.
  }
  return undefined;
}

function parseStoredValue<T extends Record<string, unknown>>(raw: unknown): Partial<T> | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    if (!raw.trim()) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Partial<T>)
        : null;
    } catch {
      return null;
    }
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Partial<T>;
  }
  return null;
}

export function createOrcaPreferencesStore<T extends Record<string, unknown> = GlobalPreferences>(
  key: string = ORCA_PREFERENCES_KEY,
  storage?: OrcaStorageLike,
  fallbackStorage?: LocalStorageLike,
): PreferencesStore<T> {
  return {
    async load(): Promise<Partial<T> | null> {
      const orcaStorage = resolveOrcaStorage(storage);
      if (orcaStorage) {
        try {
          const raw = await orcaStorage.get(key);
          return parseStoredValue<T>(raw);
        } catch {
          return null;
        }
      }
      const local = resolveLocalStorage(fallbackStorage);
      if (local) {
        try {
          return parseStoredValue<T>(local.getItem(key));
        } catch {
          return null;
        }
      }
      return null;
    },

    async save(prefs: Partial<T>): Promise<void> {
      const orcaStorage = resolveOrcaStorage(storage);
      if (orcaStorage) {
        try {
          await orcaStorage.set(key, prefs);
        } catch {
          // Ignore storage write errors to keep UI interactions responsive.
        }
        return;
      }
      const local = resolveLocalStorage(fallbackStorage);
      if (local) {
        try {
          local.setItem(key, JSON.stringify(prefs));
        } catch {
          // Ignore quota or sandbox errors.
        }
      }
    },
  };
}
