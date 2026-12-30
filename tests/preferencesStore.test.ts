import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractGlobalPreferences,
  mergeViewState,
  preferencesEqual,
  sanitizeGlobalPreferences,
  type GlobalPreferences,
} from '../src/webview/PreferencesStore';
import {
  createOrcaPreferencesStore,
  ORCA_PREFERENCES_KEY,
  type LocalStorageLike,
  type OrcaStorageLike,
} from '../src/orca/orcaPreferencesStore';
import { createVscodePreferencesStore } from '../src/vscode/vscodePreferencesStore';
import type { GridViewState } from '../src/webview/hostAdapter';

function createMemoryOrcaStorage(initial: Map<string, unknown> = new Map()): OrcaStorageLike & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>(initial);
  return {
    data,
    async get(key: string): Promise<unknown> {
      return data.get(key);
    },
    async set(key: string, value: unknown): Promise<void> {
      data.set(key, value);
    },
  };
}

function createMemoryLocalStorage(): LocalStorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string): string | null {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
  };
}

test('createOrcaPreferencesStore persists and reloads preferences via orca.storage', async () => {
  const backing = createMemoryOrcaStorage();
  const storeA = createOrcaPreferencesStore<GlobalPreferences>(ORCA_PREFERENCES_KEY, backing);

  assert.equal(await storeA.load(), null);

  const prefs: GlobalPreferences = {
    language: 'zh-CN',
    theme: 'dark',
    density: 'comfortable',
    alignText: false,
    collapseText: true,
  };
  await storeA.save(prefs);

  // Simulate reload with a fresh store instance sharing the same backing storage.
  const storeB = createOrcaPreferencesStore<GlobalPreferences>(ORCA_PREFERENCES_KEY, backing);
  assert.deepEqual(await storeB.load(), prefs);
});

test('createOrcaPreferencesStore parses JSON strings and handles invalid values gracefully', async () => {
  const cases: Array<{ value: unknown; expected: GlobalPreferences | null }> = [
    { value: null, expected: null },
    { value: undefined, expected: null },
    { value: '', expected: null },
    { value: '   ', expected: null },
    { value: '{not-json', expected: null },
    { value: '[]', expected: null },
    { value: [1, 2, 3], expected: null },
    { value: 42, expected: null },
    { value: JSON.stringify({ theme: 'light', density: 'ultra' }), expected: { theme: 'light', density: 'ultra' } },
  ];

  for (const { value, expected } of cases) {
    const backing = createMemoryOrcaStorage(new Map([[ORCA_PREFERENCES_KEY, value]]));
    const store = createOrcaPreferencesStore<GlobalPreferences>(ORCA_PREFERENCES_KEY, backing);
    assert.deepEqual(await store.load(), expected);
  }
});

test('createOrcaPreferencesStore swallows orca.storage read/write errors', async () => {
  const failing: OrcaStorageLike = {
    async get() { throw new Error('storage read failed'); },
    async set() { throw new Error('storage write failed'); },
  };
  const store = createOrcaPreferencesStore<GlobalPreferences>(ORCA_PREFERENCES_KEY, failing);

  assert.equal(await store.load(), null);
  await assert.doesNotReject(() => store.save({ theme: 'dark' }));
});

test('createOrcaPreferencesStore falls back to localStorage when orca.storage is absent', async () => {
  const local = createMemoryLocalStorage();
  const store = createOrcaPreferencesStore<GlobalPreferences>('test:prefs', undefined, local);

  assert.equal(await store.load(), null);
  await store.save({ language: 'en', density: 'compact' });
  assert.equal(local.data.get('test:prefs'), JSON.stringify({ language: 'en', density: 'compact' }));
  assert.deepEqual(await store.load(), { language: 'en', density: 'compact' });

  const failingLocal: LocalStorageLike = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('quota'); },
  };
  const failingStore = createOrcaPreferencesStore<GlobalPreferences>('test:prefs', undefined, failingLocal);
  assert.equal(await failingStore.load(), null);
  await assert.doesNotReject(() => failingStore.save({ theme: 'light' }));
});

test('createVscodePreferencesStore delegates to host getState/setState without dropping tab state', async () => {
  let state: GridViewState | undefined;
  const host = {
    getState: () => state,
    setState: (next: GridViewState) => { state = next; },
  };
  const store = createVscodePreferencesStore(host);

  assert.equal(await store.load(), null);

  state = { widths: { 0: 120 }, order: [1, 0], theme: 'dark', density: 'ultra', alignText: false, collapseText: true };
  assert.deepEqual(await store.load(), {
    theme: 'dark',
    density: 'ultra',
    alignText: false,
    collapseText: true,
  });

  await store.save({ theme: 'light', density: 'compact' });
  assert.deepEqual(state, {
    widths: { 0: 120 },
    order: [1, 0],
    theme: 'light',
    density: 'compact',
    alignText: false,
    collapseText: true,
  });
});

test('PreferencesStore helpers sanitize, extract, merge, and compare preferences', () => {
  assert.equal(sanitizeGlobalPreferences(null), null);
  assert.equal(sanitizeGlobalPreferences([]), null);
  assert.deepEqual(
    sanitizeGlobalPreferences({
      language: 'fr',
      theme: 'solarized',
      density: 'huge',
      alignText: 'yes',
      collapseText: false,
    }),
    { collapseText: false },
  );
  assert.deepEqual(
    sanitizeGlobalPreferences({
      language: 'zh-CN',
      theme: 'dark',
      density: 'comfortable',
      alignText: true,
      collapseText: false,
    }),
    {
      language: 'zh-CN',
      theme: 'dark',
      density: 'comfortable',
      alignText: true,
      collapseText: false,
    },
  );

  const extracted = extractGlobalPreferences(
    { widths: { 0: 150 }, theme: 'dark', density: 'ultra', alignText: false, collapseText: true },
    'zh-CN',
  );
  assert.deepEqual(extracted, {
    language: 'zh-CN',
    theme: 'dark',
    density: 'ultra',
    alignText: false,
    collapseText: true,
  });

  const merged = mergeViewState(
    { theme: 'dark', density: 'comfortable', alignText: false, collapseText: true },
    { widths: { 0: 200 }, hidden: [2], theme: 'light', density: 'compact' },
  );
  assert.deepEqual(merged, {
    widths: { 0: 200 },
    hidden: [2],
    theme: 'dark',
    density: 'comfortable',
    alignText: false,
    collapseText: true,
  });
  assert.deepEqual(mergeViewState(null, undefined), {});

  assert.equal(preferencesEqual({ theme: 'dark', density: 'compact' }, { theme: 'dark', density: 'compact' }), true);
  assert.equal(preferencesEqual({ theme: 'dark', density: 'compact' }, { theme: 'light', density: 'compact' }), false);
});
