/*
Encapsulate window.orca custom editor APIs: document session, viewState, saveAs,
external links, clipboard, locale, and theme synchronization.
*/
import type { Language } from '../Locale';
import type { GridViewState } from '../webview/hostAdapter';

interface OrcaDisposable {
  dispose(): void;
}

type OrcaJsonValue = string | number | boolean | null | OrcaJsonValue[] | { [key: string]: OrcaJsonValue };

interface OrcaEditorSession<T> {
  readonly value: T;
  readonly readOnly: boolean;
  change(next: T): void;
  flush(): Promise<void>;
  onReplace(listener: (value: T) => void): OrcaDisposable;
  dispose(): void;
}

interface OrcaThemeEvent {
  colorScheme: 'light' | 'dark';
}

interface OrcaFrameApi {
  readonly locale?: string;
  on(event: 'theme', listener: (theme: OrcaThemeEvent) => void): OrcaDisposable;
  on(event: 'editor.flush', listener: () => Promise<void> | void): OrcaDisposable;
  readonly document?: {
    session<T>(options?: { debounceMs?: number }): Promise<OrcaEditorSession<T>>;
    getViewState?(): OrcaJsonValue | undefined;
    setViewState?(state: OrcaJsonValue): void;
  };
  readonly files?: {
    saveAs(options: { suggestedName: string; mimeType: string; data: string }): Promise<{ status: 'saved' | 'cancelled' }>;
  };
  readonly shell?: {
    openExternal(url: string): Promise<{ opened: boolean }>;
  };
  readonly storage?: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
  };
}

const VIEW_STATE_MAX_CHARS = 16_384;

function getOrca(): OrcaFrameApi | undefined {
  return typeof globalThis !== 'undefined' && 'orca' in globalThis
    ? (globalThis as { orca?: OrcaFrameApi }).orca
    : undefined;
}

export class OrcaBridge {
  private readonly orca = getOrca();
  private session?: OrcaEditorSession<string>;
  private readonly disposables: OrcaDisposable[] = [];
  private lastClipboard = '';
  private fallbackText = '';
  private fallbackState: GridViewState = {};
  private readonly themeListeners = new Set<(dark: boolean) => void>();
  private readonly replaceListeners = new Set<(text: string) => void>();
  private readonly flushListeners = new Set<() => Promise<void> | void>();
  private themeObserver?: MutationObserver;

  get available(): boolean {
    return Boolean(this.orca);
  }

  get readOnly(): boolean {
    return this.session?.readOnly ?? false;
  }

  get storage(): OrcaFrameApi['storage'] {
    return this.orca?.storage;
  }

  get locale(): Language {
    const tag = this.orca?.locale ?? (typeof navigator !== 'undefined' ? navigator.language : 'en');
    return /^zh\b/i.test(tag) ? 'zh-CN' : 'en';
  }

  async connect(): Promise<{ text: string; readOnly: boolean }> {
    this.syncThemeClasses(this.isDarkTheme());
    this.observeDocumentTheme();

    const orca = this.orca;
    if (!orca) {
      return { text: this.fallbackText, readOnly: false };
    }

    this.disposables.push(
      orca.on('theme', theme => {
        const dark = theme.colorScheme === 'dark';
        this.syncThemeClasses(dark);
        for (const listener of this.themeListeners) listener(dark);
      }),
    );

    this.disposables.push(
      orca.on('editor.flush', async () => {
        for (const listener of this.flushListeners) await listener();
        await this.session?.flush();
      }),
    );

    if (orca.document) {
      this.session = await orca.document.session<string>({ debounceMs: 250 });
      this.disposables.push(
        this.session.onReplace(text => {
          for (const listener of this.replaceListeners) listener(text);
        }),
      );
      return { text: this.session.value, readOnly: this.session.readOnly };
    }

    return { text: this.fallbackText, readOnly: false };
  }

  onReplace(listener: (text: string) => void): () => void {
    this.replaceListeners.add(listener);
    return () => this.replaceListeners.delete(listener);
  }

  onFlush(listener: () => Promise<void> | void): () => void {
    this.flushListeners.add(listener);
    return () => this.flushListeners.delete(listener);
  }

  changeDocument(text: string): void {
    if (this.session) {
      if (!this.session.readOnly) this.session.change(text);
    } else {
      this.fallbackText = text;
    }
  }

  async flushDocument(): Promise<void> {
    if (this.session && !this.session.readOnly) {
      await this.session.flush();
    }
  }

  getViewState(): GridViewState | undefined {
    const doc = this.orca?.document;
    if (doc && typeof doc.getViewState === 'function') {
      const value = doc.getViewState();
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as unknown as GridViewState;
      }
      return undefined;
    }
    return this.fallbackState;
  }

  setViewState(state: GridViewState): void {
    this.fallbackState = state;
    const doc = this.orca?.document;
    if (doc && typeof doc.setViewState === 'function') {
      try {
        const serialized = JSON.stringify(state);
        if (serialized.length <= VIEW_STATE_MAX_CHARS) {
          doc.setViewState(JSON.parse(serialized) as OrcaJsonValue);
        }
      } catch {
        // Ignore non-serializable view state updates.
      }
    }
  }

  syncThemeClasses(dark: boolean): void {
    const mode = dark ? 'dark' : 'light';
    const docEl = document.documentElement;
    if (docEl.dataset.theme !== mode) docEl.dataset.theme = mode;
    if (docEl.style.colorScheme !== mode) docEl.style.colorScheme = mode;
    const body = document.body;
    if (body) {
      if (body.dataset.theme !== mode) body.dataset.theme = mode;
      body.classList.toggle('vscode-dark', dark);
      body.classList.toggle('vscode-light', !dark);
    }
  }

  private observeDocumentTheme(): void {
    if (this.themeObserver || typeof MutationObserver === 'undefined') return;
    let lastDark = this.isDarkTheme();
    this.themeObserver = new MutationObserver(() => {
      const dark = this.isDarkTheme();
      if (dark === lastDark) return;
      lastDark = dark;
      this.syncThemeClasses(dark);
      for (const listener of this.themeListeners) listener(dark);
    });
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
  }

  isDarkTheme(): boolean {
    if (document.documentElement.classList.contains('dark')) return true;
    if (document.documentElement.classList.contains('light')) return false;
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  }

  onThemeChange(listener: (dark: boolean) => void): () => void {
    this.themeListeners.add(listener);
    return () => this.themeListeners.delete(listener);
  }

  async saveAs(options: { suggestedName: string; mimeType: string; data: string }): Promise<'saved' | 'cancelled'> {
    if (this.orca?.files?.saveAs) {
      const result = await this.orca.files.saveAs(options);
      return result.status;
    }
    const blob = new Blob([options.data], { type: options.mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = options.suggestedName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return 'saved';
  }

  async openExternal(url: string): Promise<boolean> {
    if (!/^https?:\/\//i.test(url)) return false;
    if (this.orca?.shell?.openExternal) {
      const result = await this.orca.shell.openExternal(url);
      return result.opened;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  }

  async clipboardWrite(text: string): Promise<void> {
    this.lastClipboard = text;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      try {
        document.execCommand('copy');
      } finally {
        area.remove();
      }
    }
  }

  async clipboardRead(): Promise<string> {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return this.lastClipboard;
    }
  }

  dispose(): void {
    this.themeObserver?.disconnect();
    this.themeObserver = undefined;
    for (const d of this.disposables) d.dispose();
    this.disposables.length = 0;
    this.session?.dispose();
    this.session = undefined;
  }
}
