/*
Host transport abstraction decoupling CsvGrid from VS Code's acquireVsCodeApi().
Allows mounting CsvGrid against Orca's custom editor API, in-memory backends, or test harnesses.
*/
import type { ClientMessage, HostMessage, Query } from '../protocol';
import type { RowDensity } from './measureWidth';

export type SortSpec = { col: number; direction: 1 | -1; numeric: boolean | 'auto' };
export type OrcaQuery = Query & { sorts?: SortSpec[] };

export type GridViewState = {
  hidden?: number[];
  alignText?: boolean;
  collapseText?: boolean;
  sortTypes?: Record<number, boolean | 'auto'>;
  theme?: 'light' | 'dark';
  order?: number[];
  frozen?: number[];
  widths?: Record<number, number>;
  manualWidths?: number[];
  density?: RowDensity;
};

export interface GridHostAdapter {
  postMessage(message: ClientMessage): void;
  onMessage(handler: (message: HostMessage) => void): () => void;
  getState(): GridViewState | undefined;
  setState(state: GridViewState): void;
  isDarkTheme(): boolean;
  onThemeChange(handler: (dark: boolean) => void): () => void;
}
