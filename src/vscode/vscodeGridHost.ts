/*
VS Code webview implementation of GridHostAdapter wrapping acquireVsCodeApi().
*/
import type { ClientMessage, HostMessage } from '../protocol';
import type { GridHostAdapter, GridViewState } from '../webview/hostAdapter';

interface VsCodeApi {
  postMessage(message: ClientMessage): void;
  getState(): GridViewState | undefined;
  setState(state: GridViewState): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

function detectDarkTheme(): boolean {
  const classes = document.body.classList;
  if (classes.contains('vscode-dark') || classes.contains('vscode-high-contrast')) return true;
  if (classes.contains('vscode-light') || classes.contains('vscode-high-contrast-light')) return false;
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

export function createVsCodeGridHost(): GridHostAdapter {
  const vscode = acquireVsCodeApi();

  return {
    postMessage(message: ClientMessage): void {
      vscode.postMessage(message);
    },
    onMessage(handler: (message: HostMessage) => void): () => void {
      const listener = (event: MessageEvent<HostMessage>) => {
        if (event.data) handler(event.data);
      };
      window.addEventListener('message', listener);
      return () => window.removeEventListener('message', listener);
    },
    getState(): GridViewState | undefined {
      return vscode.getState();
    },
    setState(state: GridViewState): void {
      vscode.setState(state);
    },
    isDarkTheme(): boolean {
      return detectDarkTheme();
    },
    onThemeChange(handler: (dark: boolean) => void): () => void {
      let last = detectDarkTheme();
      const observer = new MutationObserver(() => {
        const next = detectDarkTheme();
        if (next === last) return;
        last = next;
        handler(next);
      });
      observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      return () => observer.disconnect();
    },
  };
}
