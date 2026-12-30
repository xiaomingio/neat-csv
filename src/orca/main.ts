/*
Entry point for the Neat CSV Orca custom editor plugin.
Connects OrcaBridge, the decoupled in-memory CsvBackend, and the host-agnostic CsvGrid.
*/
import '../webview/UiTranslations';
import { locale } from '../Locale';
import type { ClientMessage, HostMessage } from '../protocol';
import { CsvBackend } from './CsvBackend';
import { CsvGrid } from '../webview/CsvGrid';
import type { GridHostAdapter, GridViewState } from '../webview/hostAdapter';
import {
  extractGlobalPreferences,
  mergeViewState,
  preferencesEqual,
  sanitizeGlobalPreferences,
  type GlobalPreferences,
} from '../webview/PreferencesStore';
import { OrcaBridge } from './orcaBridge';
import { createOrcaPreferencesStore } from './orcaPreferencesStore';

async function bootstrap(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;

  const bridge = new OrcaBridge();
  const preferencesStore = createOrcaPreferencesStore<GlobalPreferences>(undefined, bridge.storage);
  const [initial, loadedPrefs] = await Promise.all([
    bridge.connect(),
    preferencesStore.load(),
  ]);
  let globalPrefs: GlobalPreferences = sanitizeGlobalPreferences(loadedPrefs) ?? {};
  locale.setLanguage(globalPrefs.language ?? bridge.locale);

  const persistGlobalPrefs = (next: GlobalPreferences): void => {
    if (preferencesEqual(globalPrefs, next)) return;
    globalPrefs = next;
    void preferencesStore.save(next);
  };

  const listeners = new Set<(message: HostMessage) => void>();
  const emit = (message: HostMessage): void => {
    for (const listener of listeners) listener(message);
  };

  const backend = new CsvBackend(nextText => {
    bridge.changeDocument(nextText);
  });
  backend.load(initial.text, { hasHeader: true, resetHistory: true });

  const emitChanged = (): void => {
    emit({
      type: 'changed',
      changes: backend.changeCount,
      canUndo: backend.canUndo,
      canRedo: backend.canRedo,
    });
  };

  bridge.onReplace(text => {
    const metadata = backend.load(text, { resetHistory: true });
    emit({ type: 'metadata', data: metadata });
    emit({ type: 'viewReset' });
    emitChanged();
  });

  const handleMessage = async (message: ClientMessage): Promise<unknown> => {
    switch (message.type) {
      case 'ready':
        return backend.getMetadata();

      case 'guideSeen':
        return null;

      case 'language':
        locale.setLanguage(message.language);
        persistGlobalPrefs({ ...globalPrefs, language: message.language });
        emit({ type: 'language', language: message.language });
        return null;

      case 'configure':
        return backend.configure(message.format);

      case 'header': {
        const metadata = backend.setHasHeader(message.enabled);
        emit({ type: 'metadata', data: metadata });
        emitChanged();
        return metadata;
      }

      case 'page':
        return backend.getPage(message.start, message.count);

      case 'query':
        return backend.setQuery(message.query);

      case 'confirmQuery':
        return backend.setQuery(message.query);

      case 'pinRows':
        return backend.pinRows(message.rows);

      case 'edit': {
        const result = backend.editCell(message.edit);
        emitChanged();
        return result;
      }

      case 'change': {
        const result = backend.applyChange(message.operation);
        emit({ type: 'metadata', data: result.metadata });
        emitChanged();
        return result;
      }

      case 'undo': {
        const metadata = backend.undo();
        if (metadata) {
          emit({ type: 'metadata', data: metadata });
          emitChanged();
        }
        return metadata;
      }

      case 'redo': {
        const metadata = backend.redo();
        if (metadata) {
          emit({ type: 'metadata', data: metadata });
          emitChanged();
        }
        return metadata;
      }

      case 'search':
        return backend.search(message.options);

      case 'check':
        return backend.check(message.options);

      case 'distinct':
        return backend.distinct(message.col);

      case 'locate':
        return backend.locate(message.row);

      case 'copy':
        return backend.copySelection(message);

      case 'stats':
        return backend.computeStats(message);

      case 'textPage':
        return backend.getTextPage(message.start, message.count);

      case 'textEdit': {
        const result = backend.applyTextEdit(message.edit);
        if (!result.error) {
          emit({ type: 'metadata', data: backend.getMetadata() });
          emitChanged();
        }
        return result;
      }

      case 'clipboardRead':
        return bridge.clipboardRead();

      case 'clipboardWrite':
        await bridge.clipboardWrite(message.text);
        return null;

      case 'openLink':
        await bridge.openExternal(message.url);
        return null;

      case 'save':
        await bridge.flushDocument();
        return null;

      case 'saveAs': {
        await bridge.saveAs({
          suggestedName: backend.format.delimiter === '\t' ? 'data.tsv' : 'data.csv',
          mimeType: backend.format.delimiter === '\t' ? 'text/tab-separated-values' : 'text/csv',
          data: backend.text,
        });
        return null;
      }

      case 'export': {
        const csv = backend.exportView(message.columns);
        await bridge.saveAs({
          suggestedName: backend.format.delimiter === '\t' ? 'export.tsv' : 'export.csv',
          mimeType: backend.format.delimiter === '\t' ? 'text/tab-separated-values' : 'text/csv',
          data: csv,
        });
        return null;
      }

      case 'versions':
        return { versions: [], bytes: 0, totalBytes: 0 };

      case 'recover':
      case 'clearVersions':
      case 'backupSettings':
      case 'promptChoice':
      case 'saveChoice':
        return null;
    }
  };

  const adapter: GridHostAdapter = {
    postMessage(message: ClientMessage): void {
      queueMicrotask(() => {
        handleMessage(message).then(
          result => emit({ type: 'response', id: message.id, result }),
          error => emit({ type: 'response', id: message.id, error: error instanceof Error ? error.message : String(error) }),
        );
      });
    },
    onMessage(handler: (message: HostMessage) => void): () => void {
      listeners.add(handler);
      return () => listeners.delete(handler);
    },
    getState(): GridViewState | undefined {
      return mergeViewState(globalPrefs, bridge.getViewState());
    },
    setState(state: GridViewState): void {
      bridge.setViewState(state);
      const extracted = extractGlobalPreferences(state, globalPrefs.language);
      persistGlobalPrefs({ ...globalPrefs, ...extracted });
    },
    isDarkTheme(): boolean {
      return bridge.isDarkTheme();
    },
    onThemeChange(handler: (dark: boolean) => void): () => void {
      return bridge.onThemeChange(handler);
    },
  };

  new CsvGrid(root, adapter);
}

void bootstrap();
