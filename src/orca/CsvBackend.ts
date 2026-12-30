/*
In-memory browser CSV backend implementing Neat CSV's protocol operations
without Node worker_threads or filesystem access. Designed as a clean,
decoupled boundary that can later be upgraded to a Web Worker for very large files.
*/
import { RE2JS } from 're2js';
import type {
  CellEdit,
  CellSelection,
  ChangeOperation,
  ChangeResult,
  CheckOptions,
  CheckResult,
  DistinctResult,
  FileFormat,
  Filter,
  LocateResult,
  Metadata,
  Page,
  Query,
  RowPinsResult,
  SearchOptions,
  SearchResult,
  SelectedCell,
  SelectionStats,
  TextEdit,
  TextEditResult,
  TextPage,
} from '../protocol';
import type { OrcaQuery, SortSpec } from '../webview/hostAdapter';
import {
  parseClipboardGrid,
  parseCsv,
  serializeCsv,
  serializeRecord,
} from './csvCodec';

type Snapshot = {
  headers: string[];
  rows: string[][];
  hasHeader: boolean;
  delimiter: string;
  newline: string;
  trailingNewline: boolean;
  hasBom: boolean;
  encoding: string;
  modifiedCells: Map<number, Set<number>>;
  modifiedHeaders: Set<number>;
  insertedRows: Set<number>;
  insertedColumns: Set<number>;
  rowPins: number[];
  changes: number;
};

const MAX_UNDO = 100;
const DISTINCT_LIMIT = 5000;
const PREVIEW_LIMIT = 4096;

function cloneSnapshot(s: Snapshot): Snapshot {
  return {
    headers: [...s.headers],
    rows: s.rows.map(r => [...r]),
    hasHeader: s.hasHeader,
    delimiter: s.delimiter,
    newline: s.newline,
    trailingNewline: s.trailingNewline,
    hasBom: s.hasBom,
    encoding: s.encoding,
    modifiedCells: new Map([...s.modifiedCells.entries()].map(([r, cols]) => [r, new Set(cols)])),
    modifiedHeaders: new Set(s.modifiedHeaders),
    insertedRows: new Set(s.insertedRows),
    insertedColumns: new Set(s.insertedColumns),
    rowPins: [...s.rowPins],
    changes: s.changes,
  };
}

function normalizeColumnName(index: number): string {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function parseNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function compileRegex(pattern: string, caseSensitive: boolean): RE2JS {
  const flags = caseSensitive ? 0 : RE2JS.CASE_INSENSITIVE;
  try {
    return RE2JS.compile(pattern, flags);
  } catch (err) {
    throw new Error(`Invalid regular expression: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function buildSearchRegex(text: string, caseSensitive?: boolean, wholeWord?: boolean, regex?: boolean): RE2JS | null {
  if (!text || (!regex && !wholeWord)) return null;
  const base = regex ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = wholeWord ? (regex ? `\\b(?:${base})\\b` : `\\b${base}\\b`) : base;
  return compileRegex(pattern, Boolean(caseSensitive));
}

function replaceAllLiteral(re: RE2JS, value: string, replacement: string): string {
  const matcher = re.matcher(value);
  let result = '';
  let cursor = 0;
  while (matcher.find()) {
    result += value.slice(cursor, matcher.start()) + replacement;
    cursor = matcher.end();
  }
  return cursor === 0 ? value : result + value.slice(cursor);
}

export class CsvBackend {
  private headers: string[] = [];
  private rows: string[][] = [];
  private hasHeader = true;
  private delimiter = ',';
  private newline = '\n';
  private trailingNewline = false;
  private hasBom = false;
  private encoding = 'utf8';
  private bytes = 0;

  private modifiedCells = new Map<number, Set<number>>();
  private modifiedHeaders = new Set<number>();
  private insertedRows = new Set<number>();
  private insertedColumns = new Set<number>();
  private rowPins: number[] = [];
  private changes = 0;

  private currentQuery: OrcaQuery = { filters: [], sort: null, sorts: [] };
  private viewOrder: number[] | null = null;
  private visiblePins: number[] = [];
  private textRevision = 1;

  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];

  private rawBaseline = '';

  constructor(private readonly onDocumentChange?: (text: string) => void) {}

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get changeCount(): number {
    return this.changes;
  }

  get text(): string {
    return this.serialize();
  }

  get format(): FileFormat {
    return { encoding: this.encoding, delimiter: this.delimiter };
  }

  load(raw: string, options: { hasHeader?: boolean; format?: FileFormat; resetHistory?: boolean } = {}): Metadata {
    this.rawBaseline = raw;
    const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : undefined;
    this.bytes = encoder ? encoder.encode(raw).byteLength : raw.length;
    const parsed = parseCsv(raw, options.format?.delimiter);
    this.delimiter = options.format?.delimiter ?? parsed.delimiter;
    this.newline = parsed.newline;
    this.trailingNewline = parsed.trailingNewline;
    this.hasBom = parsed.hasBom;
    this.encoding = options.format?.encoding ?? 'utf8';
    this.hasHeader = options.hasHeader ?? this.hasHeader;

    const maxCols = parsed.rows.reduce((max, row) => Math.max(max, row.length), 0);
    if (this.hasHeader && parsed.rows.length > 0) {
      const first = parsed.rows[0]!;
      this.headers = Array.from({ length: maxCols }, (_, i) => first[i] ?? '');
      this.rows = parsed.rows.slice(1).map(row => this.padRow(row, maxCols));
    } else {
      this.headers = Array.from({ length: maxCols }, (_, i) => normalizeColumnName(i));
      this.rows = parsed.rows.map(row => this.padRow(row, maxCols));
    }

    if (options.resetHistory !== false) {
      this.undoStack = [];
      this.redoStack = [];
      this.modifiedCells.clear();
      this.modifiedHeaders.clear();
      this.insertedRows.clear();
      this.insertedColumns.clear();
      this.rowPins = [];
      this.changes = 0;
      this.currentQuery = { filters: [], sort: null, sorts: [] };
    }
    this.textRevision++;
    this.recomputeView();
    return this.getMetadata();
  }

  configure(format: FileFormat): Metadata {
    const current = this.serialize();
    this.encoding = format.encoding || 'utf8';
    return this.load(format.delimiter ? this.rawBaseline : current, {
      hasHeader: this.hasHeader,
      format,
      resetHistory: true,
    });
  }

  setHasHeader(enabled: boolean): Metadata {
    if (this.hasHeader === enabled) return this.getMetadata();
    this.pushUndo();
    if (enabled) {
      if (this.rows.length > 0) {
        const first = this.rows.shift()!;
        this.headers = Array.from({ length: Math.max(this.headers.length, first.length) }, (_, i) => first[i] ?? '');
      }
    } else {
      if (this.headers.length > 0) {
        this.rows.unshift([...this.headers]);
        this.headers = this.headers.map((_, i) => normalizeColumnName(i));
      }
    }
    this.hasHeader = enabled;
    this.modifiedHeaders.clear();
    this.modifiedCells.clear();
    this.insertedRows.clear();
    this.rowPins = [];
    this.currentQuery = { filters: [], sort: null };
    this.textRevision++;
    this.changes++;
    this.recomputeView();
    this.emitDocument();
    return this.getMetadata();
  }

  getMetadata(): Metadata {
    return {
      headers: [...this.headers],
      rows: this.rows.length,
      bytes: this.bytes,
      scanned: this.bytes,
      complete: true,
      delimiter: this.delimiter,
      newline: this.newline,
      hasHeader: this.hasHeader,
      encoding: this.encoding,
      ...(this.modifiedHeaders.size ? { modifiedHeaders: [...this.modifiedHeaders] } : {}),
      ...(this.insertedColumns.size ? { insertedColumns: [...this.insertedColumns] } : {}),
      ...(this.visiblePins.length ? { pinnedRows: [...this.visiblePins] } : {}),
    };
  }

  private padRow(row: string[], width: number): string[] {
    if (row.length >= width) return [...row];
    return [...row, ...new Array<string>(width - row.length).fill('')];
  }

  private captureSnapshot(): Snapshot {
    return cloneSnapshot({
      headers: this.headers,
      rows: this.rows,
      hasHeader: this.hasHeader,
      delimiter: this.delimiter,
      newline: this.newline,
      trailingNewline: this.trailingNewline,
      hasBom: this.hasBom,
      encoding: this.encoding,
      modifiedCells: this.modifiedCells,
      modifiedHeaders: this.modifiedHeaders,
      insertedRows: this.insertedRows,
      insertedColumns: this.insertedColumns,
      rowPins: this.rowPins,
      changes: this.changes,
    });
  }

  private restoreSnapshot(s: Snapshot): void {
    this.headers = [...s.headers];
    this.rows = s.rows.map(r => [...r]);
    this.hasHeader = s.hasHeader;
    this.delimiter = s.delimiter;
    this.newline = s.newline;
    this.trailingNewline = s.trailingNewline;
    this.hasBom = s.hasBom;
    this.encoding = s.encoding;
    this.modifiedCells = new Map([...s.modifiedCells.entries()].map(([r, cols]) => [r, new Set(cols)]));
    this.modifiedHeaders = new Set(s.modifiedHeaders);
    this.insertedRows = new Set(s.insertedRows);
    this.insertedColumns = new Set(s.insertedColumns);
    this.rowPins = [...s.rowPins];
    this.changes = s.changes;
    this.textRevision++;
    this.recomputeView();
    this.emitDocument();
  }

  private pushUndo(): void {
    this.undoStack.push(this.captureSnapshot());
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  undo(): Metadata | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push(this.captureSnapshot());
    this.restoreSnapshot(prev);
    return this.getMetadata();
  }

  redo(): Metadata | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push(this.captureSnapshot());
    this.restoreSnapshot(next);
    return this.getMetadata();
  }

  private serialize(): string {
    const allRows = this.hasHeader && this.headers.length > 0 ? [this.headers, ...this.rows] : this.rows;
    return serializeCsv(allRows, this.delimiter, this.newline, {
      trailingNewline: this.trailingNewline,
      hasBom: this.hasBom,
    });
  }

  exportView(columns: number[]): string {
    const ordered = this.getViewIndices();
    const headerRow = this.hasHeader && this.headers.length > 0
      ? [columns.map(col => this.headers[col] ?? '')]
      : [];
    const dataRows = ordered.map(id => {
      const row = this.rows[id] ?? [];
      return columns.map(col => row[col] ?? '');
    });
    return serializeCsv([...headerRow, ...dataRows], this.delimiter, this.newline, {
      trailingNewline: this.trailingNewline,
      hasBom: this.hasBom,
    });
  }

  private emitDocument(): void {
    const next = this.serialize();
    const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : undefined;
    this.bytes = encoder ? encoder.encode(next).byteLength : next.length;
    this.onDocumentChange?.(next);
  }

  private getViewIndices(): number[] {
    if (this.viewOrder) return this.viewOrder;
    return Array.from({ length: this.rows.length }, (_, i) => i);
  }

  private markCellModified(rowId: number, col: number): void {
    let set = this.modifiedCells.get(rowId);
    if (!set) {
      set = new Set();
      this.modifiedCells.set(rowId, set);
    }
    set.add(col);
  }

  private matchesFilter(row: string[], filter: Filter, regexCache: Map<Filter, RE2JS>): boolean {
    const value = row[filter.col] ?? '';
    const type = filter.type ?? 'text';
    if (type === 'empty') return value.trim() === '';
    if (type === 'notEmpty') return value.trim() !== '';
    if (type === 'values') return (filter as Extract<Filter, { type: 'values' }>).values.includes(value);
    if (type === 'regex') {
      const re = regexCache.get(filter);
      return re ? re.matcher(value).find() : false;
    }
    if (type === 'number') {
      const f = filter as Extract<Filter, { type: 'number' }>;
      const num = parseNumber(value);
      if (num === null) return false;
      switch (f.operator) {
        case 'eq': return num === f.value;
        case 'ne': return num !== f.value;
        case 'gt': return num > f.value;
        case 'gte': return num >= f.value;
        case 'lt': return num < f.value;
        case 'lte': return num <= f.value;
        case 'between': return num >= f.value && num <= (f.max ?? f.value);
      }
    }
    const textFilter = filter as { text: string };
    return value.toLocaleLowerCase().includes(textFilter.text.toLocaleLowerCase());
  }

  private recomputeView(): void {
    const { filters, sort } = this.currentQuery;
    const pinSet = new Set(this.rowPins.filter(id => id >= 0 && id < this.rows.length));

    const regexCache = new Map<Filter, RE2JS>();
    for (const filter of filters) {
      if (filter.type === 'regex') {
        regexCache.set(filter, compileRegex(filter.text, false));
      }
    }

    let indices: number[];
    if (filters.length === 0) {
      indices = Array.from({ length: this.rows.length }, (_, i) => i);
    } else {
      indices = [];
      for (let i = 0; i < this.rows.length; i++) {
        const row = this.rows[i]!;
        if (filters.every(f => this.matchesFilter(row, f, regexCache))) {
          indices.push(i);
        }
      }
    }

    const sorts: SortSpec[] =
      this.currentQuery.sorts && this.currentQuery.sorts.length > 0
        ? this.currentQuery.sorts
        : sort
          ? [sort]
          : [];

    if (sorts.length > 0) {
      const prepared = sorts.map(spec => {
        let compareNumeric = spec.numeric === true;
        if (spec.numeric === 'auto') {
          let hasNumeric = false;
          let hasText = false;
          // Auto uses the entire source column, including rows hidden by filters.
          for (const row of this.rows) {
            const val = (row[spec.col] ?? '').trim();
            if (!val) continue;
            if (parseNumber(val) !== null) hasNumeric = true;
            else hasText = true;
          }
          compareNumeric = hasNumeric && !hasText;
        }
        return { ...spec, compareNumeric };
      });

      indices.sort((a, b) => {
        for (const spec of prepared) {
          const va = this.rows[a]?.[spec.col] ?? '';
          const vb = this.rows[b]?.[spec.col] ?? '';
          if (spec.compareNumeric) {
            const na = parseNumber(va);
            const nb = parseNumber(vb);
            if (na === null && nb === null) continue;
            if (na === null) return 1;
            if (nb === null) return -1;
            if (na !== nb) return (na - nb) * spec.direction;
            continue;
          }
          const ea = va.trim() === '';
          const eb = vb.trim() === '';
          // Missing values always sort last; Text preserves case and leading zeros.
          if (ea && eb) continue;
          if (ea) return 1;
          if (eb) return -1;
          const cmp = va < vb ? -1 : va > vb ? 1 : 0;
          if (cmp !== 0) return cmp * spec.direction;
        }
        return a - b;
      });
    }

    if (pinSet.size > 0) {
      const visibleSet = new Set(indices);
      this.visiblePins = this.rowPins.filter(id => visibleSet.has(id));
      const pinnedIds = new Set(this.visiblePins);
      this.viewOrder = [...this.visiblePins, ...indices.filter(id => !pinnedIds.has(id))];
    } else {
      this.visiblePins = [];
      this.viewOrder = filters.length === 0 && sorts.length === 0 ? null : indices;
    }
  }

  setQuery(query: Query): { total: number } {
    const ext = query as OrcaQuery;
    const sorts: SortSpec[] =
      ext.sorts && ext.sorts.length > 0
        ? ext.sorts.map(s => ({ ...s }))
        : ext.sort
          ? [{ ...ext.sort }]
          : [];
    this.currentQuery = {
      filters: [...ext.filters],
      sort: sorts[0] ? { ...sorts[0] } : null,
      sorts,
    };
    this.recomputeView();
    return { total: this.viewOrder ? this.viewOrder.length : this.rows.length };
  }

  pinRows(rows: number[]): RowPinsResult {
    const valid = [...new Set(rows.filter(id => id >= 0 && id < this.rows.length))];
    this.rowPins = valid;
    this.recomputeView();
    return {
      rows: [...this.rowPins],
      visibleRows: [...this.visiblePins],
      total: this.viewOrder ? this.viewOrder.length : this.rows.length,
    };
  }

  getPage(start: number, count: number): Page {
    const order = this.getViewIndices();
    const clampedStart = Math.max(0, Math.min(start, order.length));
    const end = Math.min(order.length, clampedStart + Math.max(0, count));
    const rows: Page['rows'] = [];
    for (let i = clampedStart; i < end; i++) {
      const id = order[i]!;
      const values = (this.rows[id] ?? []).map(v =>
        count === 1 ? v : v.length > PREVIEW_LIMIT ? v.slice(0, PREVIEW_LIMIT) : v,
      );
      const modified = this.modifiedCells.get(id);
      rows.push({
        id,
        values,
        modified: modified ? [...modified] : [],
        ...(this.insertedRows.has(id) ? { inserted: true } : {}),
      });
    }
    return {
      rows,
      total: order.length,
      start: clampedStart,
      ...(this.insertedColumns.size ? { insertedColumns: [...this.insertedColumns] } : {}),
      ...(this.visiblePins.length ? { pinnedRows: [...this.visiblePins] } : {}),
    };
  }

  editCell(edit: CellEdit): { value: string; changes: number } {
    const row = this.rows[edit.row];
    if (!row) throw new Error('Row does not exist.');
    const oldValue = row[edit.col] ?? '';
    if (oldValue === edit.value) return { value: edit.value, changes: this.changes };
    this.pushUndo();
    while (row.length <= edit.col) row.push('');
    row[edit.col] = edit.value;
    this.markCellModified(edit.row, edit.col);
    this.changes++;
    this.textRevision++;
    this.recomputeView();
    this.emitDocument();
    return { value: edit.value, changes: this.changes };
  }

  private resolveSelectionCells(sel: CellSelection): { rowId: number; col: number }[] {
    const order = this.getViewIndices();
    if (sel.cells) {
      return sel.cells
        .filter(c => c.row >= 0 && c.row < order.length)
        .map(c => ({ rowId: order[c.row]!, col: c.col }));
    }
    const ranges = sel.ranges ?? [{ start: sel.start, count: sel.count }];
    const result: { rowId: number; col: number }[] = [];
    for (const range of ranges) {
      const end = Math.min(order.length, range.start + range.count);
      for (let i = Math.max(0, range.start); i < end; i++) {
        const rowId = order[i]!;
        for (const col of sel.columns) {
          result.push({ rowId, col });
        }
      }
    }
    return result;
  }

  applyChange(operation: ChangeOperation): ChangeResult {
    this.pushUndo();
    const order = this.getViewIndices();

    switch (operation.kind) {
      case 'cells': {
        for (const edit of operation.edits) {
          const row = this.rows[edit.row];
          if (!row) continue;
          while (row.length <= edit.col) row.push('');
          if (row[edit.col] !== edit.value) {
            row[edit.col] = edit.value;
            this.markCellModified(edit.row, edit.col);
            this.changes++;
          }
        }
        break;
      }

      case 'fill': {
        const cells = this.resolveSelectionCells(operation.selection);
        for (const { rowId, col } of cells) {
          const row = this.rows[rowId];
          if (!row) continue;
          while (row.length <= col) row.push('');
          if (row[col] !== operation.value) {
            row[col] = operation.value;
            this.markCellModified(rowId, col);
            this.changes++;
          }
        }
        break;
      }

      case 'paste': {
        const grid = parseClipboardGrid(operation.text);
        for (let r = 0; r < grid.length; r++) {
          const viewIndex = operation.row + r;
          if (viewIndex >= order.length) break;
          const rowId = order[viewIndex]!;
          const row = this.rows[rowId]!;
          const sourceRow = grid[r]!;
          for (let c = 0; c < sourceRow.length && c < operation.columns.length; c++) {
            const col = operation.columns[c]!;
            const nextVal = sourceRow[c] ?? '';
            while (row.length <= col) row.push('');
            if (row[col] !== nextVal) {
              row[col] = nextVal;
              this.markCellModified(rowId, col);
              this.changes++;
            }
          }
        }
        break;
      }

      case 'replace': {
        const allowedSet = operation.selection
          ? new Set(this.resolveSelectionCells(operation.selection).map(c => `${c.rowId}:${c.col}`))
          : undefined;
        const { text, columns, caseSensitive, wholeWord, regex } = operation.search;
        const re = buildSearchRegex(text, caseSensitive, wholeWord, regex);
        const needle = caseSensitive ? text : text.toLocaleLowerCase();
        const colList = columns?.length ? columns : this.headers.map((_, i) => i);

        for (let rowId = 0; rowId < this.rows.length; rowId++) {
          const row = this.rows[rowId]!;
          for (const col of colList) {
            if (allowedSet && !allowedSet.has(`${rowId}:${col}`)) continue;
            const value = row[col] ?? '';
            let next: string;
            if (re) {
              next = regex ? re.matcher(value).replaceAll(operation.replacement) : replaceAllLiteral(re, value, operation.replacement);
            } else if (caseSensitive) {
              next = text ? value.split(text).join(operation.replacement) : value;
            } else {
              next = text ? replaceCaseInsensitive(value, needle, operation.replacement) : value;
            }
            if (next !== value) {
              while (row.length <= col) row.push('');
              row[col] = next;
              this.markCellModified(rowId, col);
              this.changes++;
            }
          }
        }
        break;
      }

      case 'insertRows': {
        const at = Math.max(0, Math.min(operation.at, this.rows.length));
        const count = Math.max(1, operation.count);
        const width = this.headers.length;
        const blank = Array.from({ length: count }, () => new Array<string>(width).fill(''));
        this.rows.splice(at, 0, ...blank);
        const nextMod = new Map<number, Set<number>>();
        for (const [r, cols] of this.modifiedCells) {
          nextMod.set(r >= at ? r + count : r, cols);
        }
        this.modifiedCells = nextMod;
        const nextIns = new Set<number>();
        for (const r of this.insertedRows) nextIns.add(r >= at ? r + count : r);
        for (let i = 0; i < count; i++) nextIns.add(at + i);
        this.insertedRows = nextIns;
        this.rowPins = this.rowPins.map(r => (r >= at ? r + count : r));
        this.changes += count;
        break;
      }

      case 'deleteRows': {
        const toDelete = new Set(operation.rows);
        if (toDelete.size === 0) break;
        const nextRows: string[][] = [];
        const idMap = new Map<number, number>();
        for (let i = 0; i < this.rows.length; i++) {
          if (!toDelete.has(i)) {
            idMap.set(i, nextRows.length);
            nextRows.push(this.rows[i]!);
          }
        }
        this.rows = nextRows;
        const nextMod = new Map<number, Set<number>>();
        for (const [r, cols] of this.modifiedCells) {
          const mapped = idMap.get(r);
          if (mapped !== undefined) nextMod.set(mapped, cols);
        }
        this.modifiedCells = nextMod;
        const nextIns = new Set<number>();
        for (const r of this.insertedRows) {
          const mapped = idMap.get(r);
          if (mapped !== undefined) nextIns.add(mapped);
        }
        this.insertedRows = nextIns;
        this.rowPins = this.rowPins.map(r => idMap.get(r)).filter((v): v is number => v !== undefined);
        this.changes += toDelete.size;
        break;
      }

      case 'moveRow': {
        const { row, before } = operation;
        if (row < 0 || row >= this.rows.length) break;
        const target = Math.max(0, Math.min(before, this.rows.length));
        if (target === row || target === row + 1) break;
        const [moved] = this.rows.splice(row, 1);
        const insertAt = target > row ? target - 1 : target;
        this.rows.splice(insertAt, 0, moved!);
        this.modifiedCells.clear();
        this.insertedRows.clear();
        this.rowPins = [];
        this.changes++;
        break;
      }

      case 'renameColumn': {
        if (operation.col >= 0 && operation.col < this.headers.length) {
          if (this.headers[operation.col] !== operation.name) {
            this.headers[operation.col] = operation.name;
            this.modifiedHeaders.add(operation.col);
            this.changes++;
          }
        }
        break;
      }

      case 'moveColumn': {
        const { col, before } = operation;
        if (col < 0 || col >= this.headers.length) break;
        const target = Math.max(0, Math.min(before, this.headers.length));
        if (target === col || target === col + 1) break;
        const insertAt = target > col ? target - 1 : target;
        const [h] = this.headers.splice(col, 1);
        this.headers.splice(insertAt, 0, h!);
        for (const row of this.rows) {
          while (row.length < this.headers.length) row.push('');
          const [v] = row.splice(col, 1);
          row.splice(insertAt, 0, v!);
        }
        this.modifiedCells.clear();
        this.modifiedHeaders.clear();
        this.insertedColumns.clear();
        this.changes++;
        break;
      }

      case 'insertColumn': {
        const at = Math.max(0, Math.min(operation.at, this.headers.length));
        this.headers.splice(at, 0, operation.name);
        for (const row of this.rows) {
          while (row.length < this.headers.length - 1) row.push('');
          row.splice(at, 0, '');
        }
        const nextIns = new Set<number>();
        for (const c of this.insertedColumns) nextIns.add(c >= at ? c + 1 : c);
        nextIns.add(at);
        this.insertedColumns = nextIns;
        this.changes++;
        break;
      }

      case 'deleteColumns': {
        const del = new Set(operation.columns);
        if (del.size === 0) break;
        this.headers = this.headers.filter((_, i) => !del.has(i));
        this.rows = this.rows.map(row => row.filter((_, i) => !del.has(i)));
        this.modifiedCells.clear();
        this.modifiedHeaders.clear();
        this.insertedColumns.clear();
        this.changes += del.size;
        break;
      }
    }

    this.textRevision++;
    this.recomputeView();
    this.emitDocument();
    return {
      before: '',
      after: '',
      changes: this.changes,
      metadata: this.getMetadata(),
    };
  }

  search(options: SearchOptions): SearchResult {
    const { text, columns, caseSensitive, wholeWord, regex, after, limit = 200, selection } = options;
    if (!text) return { matches: [], total: 0, truncated: false };
    const re = buildSearchRegex(text, caseSensitive, wholeWord, regex);
    const needle = caseSensitive ? text : text.toLocaleLowerCase();
    const colList = columns?.length ? columns : this.headers.map((_, i) => i);
    const allowedSet = selection
      ? new Set(this.resolveSelectionCells(selection).map(c => `${c.rowId}:${c.col}`))
      : undefined;

    const matches: SearchResult['matches'] = [];
    let total = 0;
    let passedAfter = !after;

    for (let rowId = 0; rowId < this.rows.length; rowId++) {
      const row = this.rows[rowId]!;
      for (const col of colList) {
        if (!passedAfter) {
          if (after && (rowId > after.row || (rowId === after.row && col > after.col))) {
            passedAfter = true;
          } else {
            continue;
          }
        }
        if (allowedSet && !allowedSet.has(`${rowId}:${col}`)) continue;
        const value = row[col] ?? '';
        const matched = re
          ? re.matcher(value).find()
          : (caseSensitive ? value : value.toLocaleLowerCase()).includes(needle);
        if (matched) {
          total++;
          if (matches.length < limit) {
            matches.push({ row: rowId, col, value: value.slice(0, 200) });
          }
        }
      }
    }

    return { matches, total, truncated: total > matches.length };
  }

  check(options: CheckOptions): CheckResult {
    const { kind, columns, limit = 200, after } = options;
    const colList = columns?.length ? columns : this.headers.map((_, i) => i);
    const issues: CheckResult['issues'] = [];
    let total = 0;

    if (kind === 'missing') {
      for (let rowId = 0; rowId < this.rows.length; rowId++) {
        const row = this.rows[rowId]!;
        for (const col of colList) {
          if (after && (rowId < after.row || (rowId === after.row && after.col !== undefined && col <= after.col))) {
            continue;
          }
          const value = row[col] ?? '';
          if (value.trim() === '') {
            total++;
            if (issues.length < limit) issues.push({ row: rowId, col, value });
          }
        }
      }
    } else if (kind === 'ragged') {
      const expected = this.headers.length;
      for (let rowId = 0; rowId < this.rows.length; rowId++) {
        if (after && rowId <= after.row) continue;
        const len = this.rows[rowId]!.length;
        if (len !== expected) {
          total++;
          if (issues.length < limit) issues.push({ row: rowId, value: String(len) });
        }
      }
    } else if (kind === 'duplicates') {
      const seen = new Map<string, number>();
      for (let rowId = 0; rowId < this.rows.length; rowId++) {
        const row = this.rows[rowId]!;
        const key = JSON.stringify(colList.map(c => row[c] ?? ''));
        if (seen.has(key)) {
          if (!after || rowId > after.row) {
            total++;
            if (issues.length < limit) issues.push({ row: rowId, value: key });
          }
        } else {
          seen.set(key, rowId);
        }
      }
    }

    return { issues, total, truncated: total > issues.length };
  }

  distinct(col: number): DistinctResult {
    const counts = new Map<string, number>();
    for (const row of this.rows) {
      const value = row[col] ?? '';
      counts.set(value, (counts.get(value) ?? 0) + 1);
      if (counts.size > DISTINCT_LIMIT) {
        throw new Error(`This column has more than ${DISTINCT_LIMIT.toLocaleString()} unique values.`);
      }
    }
    const values = [...counts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
    return { values, total: values.length };
  }

  locate(rowId: number): LocateResult {
    if (!this.viewOrder) {
      return { row: rowId, index: rowId >= 0 && rowId < this.rows.length ? rowId : null };
    }
    const index = this.viewOrder.indexOf(rowId);
    return { row: rowId, index: index === -1 ? null : index };
  }

  copySelection(params: {
    start: number;
    count: number;
    columns: number[];
    ranges?: { start: number; count: number }[];
    cells?: SelectedCell[];
    includeHeaders?: boolean;
  }): string {
    const order = this.getViewIndices();
    const lines: string[] = [];
    if (params.includeHeaders) {
      lines.push(params.columns.map(col => this.headers[col] ?? '').join('\t'));
    }
    if (params.cells?.length) {
      const byRow = new Map<number, Map<number, string>>();
      for (const cell of params.cells) {
        const rowId = order[cell.row];
        if (rowId === undefined) continue;
        let rowMap = byRow.get(cell.row);
        if (!rowMap) {
          rowMap = new Map();
          byRow.set(cell.row, rowMap);
        }
        rowMap.set(cell.col, this.rows[rowId]?.[cell.col] ?? '');
      }
      for (const rowIndex of [...byRow.keys()].sort((a, b) => a - b)) {
        const rowMap = byRow.get(rowIndex)!;
        lines.push(params.columns.map(col => rowMap.get(col) ?? '').join('\t'));
      }
    } else {
      const ranges = params.ranges ?? [{ start: params.start, count: params.count }];
      for (const range of ranges) {
        const end = Math.min(order.length, range.start + range.count);
        for (let i = Math.max(0, range.start); i < end; i++) {
          const row = this.rows[order[i]!] ?? [];
          lines.push(params.columns.map(col => row[col] ?? '').join('\t'));
        }
      }
    }
    return lines.join('\n');
  }

  computeStats(params: {
    start: number;
    count: number;
    columns: number[];
    ranges?: { start: number; count: number }[];
    cells?: SelectedCell[];
  }): SelectionStats {
    const cells = this.resolveSelectionCells({
      start: params.start,
      count: params.count,
      columns: params.columns,
      ranges: params.ranges,
      cells: params.cells,
    });
    let count = 0;
    let numericCount = 0;
    let nonEmptyCount = 0;
    let min: number | null = null;
    let max: number | null = null;
    let sum = 0;

    for (const { rowId, col } of cells) {
      const value = this.rows[rowId]?.[col] ?? '';
      count++;
      if (value.trim() !== '') nonEmptyCount++;
      const num = parseNumber(value);
      if (num !== null) {
        numericCount++;
        sum += num;
        if (min === null || num < min) min = num;
        if (max === null || num > max) max = num;
      }
    }

    return {
      count,
      numericCount,
      nonEmptyCount,
      min,
      max,
      sum,
      average: numericCount > 0 ? sum / numericCount : null,
    };
  }

  private getAllRecords(): string[][] {
    return this.hasHeader && this.headers.length > 0 ? [this.headers, ...this.rows] : this.rows;
  }

  getTextPage(start: number, count: number): TextPage {
    const records = this.getAllRecords();
    const total = records.length;
    const clampedStart = Math.max(0, Math.min(start, total));
    const end = Math.min(total, clampedStart + Math.max(0, count));
    const slice = records.slice(clampedStart, end);
    const text = slice.map(row => serializeRecord(row, this.delimiter)).join(this.newline);
    return {
      start: clampedStart,
      count: slice.length,
      total,
      text,
      revision: this.textRevision,
      delimiter: this.delimiter,
      newline: this.newline,
    };
  }

  applyTextEdit(edit: TextEdit): TextEditResult {
    const beforePage = this.getTextPage(edit.start, edit.count);
    const records = this.getAllRecords();
    const parsed = edit.text.length > 0 ? parseCsv(edit.text, this.delimiter).rows : [];

    // Guard unclosed quotes
    if (hasUnclosedQuote(edit.text)) {
      return {
        before: beforePage.text,
        page: { ...beforePage, draftError: 'Unclosed double quote in CSV text.' },
        changes: this.changes,
        error: 'Unclosed double quote in CSV text.',
      };
    }

    this.pushUndo();
    const nextAll = [
      ...records.slice(0, edit.start),
      ...parsed,
      ...records.slice(edit.start + edit.count),
    ];
    const maxCols = Math.max(
      this.headers.length,
      nextAll.reduce((m, r) => Math.max(m, r.length), 0),
    );
    if (this.hasHeader && nextAll.length > 0) {
      this.headers = Array.from({ length: maxCols }, (_, i) => nextAll[0]![i] ?? '');
      this.rows = nextAll.slice(1).map(r => this.padRow(r, maxCols));
    } else {
      this.headers = Array.from({ length: maxCols }, (_, i) => normalizeColumnName(i));
      this.rows = nextAll.map(r => this.padRow(r, maxCols));
    }

    this.modifiedCells.clear();
    this.modifiedHeaders.clear();
    this.changes++;
    this.textRevision++;
    this.recomputeView();
    this.emitDocument();

    return {
      before: beforePage.text,
      page: this.getTextPage(edit.start, Math.max(parsed.length, edit.count)),
      changes: this.changes,
    };
  }
}

function replaceCaseInsensitive(source: string, lowerNeedle: string, replacement: string): string {
  const lower = source.toLocaleLowerCase();
  if (!lowerNeedle) return source;
  let result = '';
  let from = 0;
  while (from < source.length) {
    const idx = lower.indexOf(lowerNeedle, from);
    if (idx === -1) {
      result += source.slice(from);
      break;
    }
    result += source.slice(from, idx) + replacement;
    from = idx + lowerNeedle.length;
  }
  return result;
}

function hasUnclosedQuote(text: string): boolean {
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else quoted = !quoted;
    }
  }
  return quoted;
}
