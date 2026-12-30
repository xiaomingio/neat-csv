import test from 'node:test';
import assert from 'node:assert/strict';
import { CsvBackend } from '../src/orca/CsvBackend';
import { parseCsv } from '../src/orca/csvCodec';
import type { ChangeOperation, Filter } from '../src/protocol';

function fixture(raw = 'name,n,group\nAlpha,0,A\nbeta,2,B\nALPHA,10,A\n, ,B\ngamma,no,C', hasHeader = true) {
  const writes: string[] = [];
  const backend = new CsvBackend(text => writes.push(text));
  backend.load(raw, { hasHeader });
  return { backend, writes };
}
const rows = (b: CsvBackend) => b.getPage(0, 1000).rows.map(r => r.values);
const ids = (b: CsvBackend) => b.getPage(0, 1000).rows.map(r => r.id);

test('load pads ragged records, reports UTF-8 bytes and copies metadata without sharing mutable arrays', () => {
  const { backend, writes } = fixture('\ufeffa;b\r\n雪;0;extra\r\nshort\r\n');
  const metadata = backend.getMetadata();
  assert.deepEqual(metadata.headers, ['a', 'b', '']);
  assert.equal(metadata.bytes, Buffer.byteLength('\ufeffa;b\r\n雪;0;extra\r\nshort\r\n'));
  assert.equal(metadata.scanned, metadata.bytes);
  assert.equal(metadata.complete, true);
  assert.equal(metadata.rows, 2);
  assert.equal(metadata.delimiter, ';');
  assert.equal(metadata.newline, '\r\n');
  assert.deepEqual(rows(backend), [['雪', '0', 'extra'], ['short', '', '']]);
  metadata.headers[0] = 'changed externally';
  assert.equal(backend.getMetadata().headers[0], 'a');
  assert.deepEqual(writes, []);
});

test('headerless and empty documents generate spreadsheet column labels and toggle real headers undoably', () => {
  const { backend, writes } = fixture(Array.from({ length: 28 }, (_, i) => `${i}`).join(','), false);
  assert.deepEqual(backend.getMetadata().headers.slice(24), ['Y', 'Z', 'AA', 'AB']);
  const original = backend.text;
  backend.setHasHeader(true);
  assert.equal(backend.getMetadata().rows, 0);
  assert.equal(backend.getMetadata().headers[0], '0');
  assert.equal(backend.text, original);
  backend.setHasHeader(false);
  assert.equal(backend.getMetadata().rows, 1);
  assert.equal(backend.undo()?.hasHeader, true);
  assert.equal(backend.redo()?.hasHeader, false);
  const count = writes.length;
  backend.setHasHeader(false);
  assert.equal(writes.length, count);
  backend.load('');
  assert.deepEqual(backend.getMetadata().headers, []);
  backend.setHasHeader(true); backend.setHasHeader(false);
  assert.equal(backend.text, '');
  assert.equal(backend.undo()?.hasHeader, true);
});

test('configure reparses the original delimiter and resets query, history and modification markers', () => {
  const { backend } = fixture('a;b\n1;2');
  backend.editCell({ row: 0, col: 0, value: 'changed' });
  backend.setQuery({ filters: [{ col: 0, text: 'absent' }], sort: null });
  assert.equal(backend.configure({ encoding: 'utf8', delimiter: ',' }).rows, 1);
  assert.deepEqual(backend.format, { encoding: 'utf8', delimiter: ',' });
  assert.deepEqual(rows(backend), [['1;2']]);
  assert.equal(backend.canUndo, false);
  assert.equal(backend.changeCount, 0);
  backend.configure({ encoding: 'utf8' });
  assert.equal(backend.format.encoding, 'utf8');
});

test('paging clamps windows, copies cell values and truncates only multirow previews', () => {
  const long = 'x'.repeat(5000);
  const { backend } = fixture(`a\n${long}\nb`);
  assert.equal(backend.getPage(-5, 1).start, 0);
  assert.equal(backend.getPage(0, 1).rows[0].values[0], long);
  const page = backend.getPage(0, 2);
  assert.equal(page.rows[0].values[0].length, 4096);
  page.rows[0].values[0] = 'external';
  assert.equal(backend.getPage(0, 1).rows[0].values[0], long);
  assert.deepEqual(backend.getPage(99, 2), { rows: [], total: 2, start: 2 });
  assert.equal(backend.getPage(0, -1).rows.length, 0);
});

const filterCases: [string, Filter, number[]][] = [
  ['text', { col: 0, text: 'ALP' }, [0, 2]],
  ['regex', { col: 0, type: 'regex', text: '^alpha$' }, [0, 2]],
  ['values', { col: 0, type: 'values', values: ['Alpha', ''] }, [0, 3]],
  ['empty', { col: 1, type: 'empty' }, [3]],
  ['notEmpty', { col: 1, type: 'notEmpty' }, [0, 1, 2, 4]],
  ['eq', { col: 1, type: 'number', operator: 'eq', value: 0 }, [0]],
  ['ne', { col: 1, type: 'number', operator: 'ne', value: 2 }, [0, 2]],
  ['gt', { col: 1, type: 'number', operator: 'gt', value: 2 }, [2]],
  ['gte', { col: 1, type: 'number', operator: 'gte', value: 2 }, [1, 2]],
  ['lt', { col: 1, type: 'number', operator: 'lt', value: 2 }, [0]],
  ['lte', { col: 1, type: 'number', operator: 'lte', value: 2 }, [0, 1]],
  ['between', { col: 1, type: 'number', operator: 'between', value: 0, max: 2 }, [0, 1]],
  ['between point', { col: 1, type: 'number', operator: 'between', value: 2 }, [1]],
];
for (const [label, filter, expected] of filterCases) test(`Orca ${label} filtering includes exact expected source rows`, () => {
  const { backend } = fixture();
  assert.equal(backend.setQuery({ filters: [filter], sort: null }).total, expected.length);
  assert.deepEqual(ids(backend), expected);
});

test('filters combine with AND, use current edits, support missing fields and keep an applied view after invalid regex', () => {
  const { backend } = fixture();
  backend.setQuery({ filters: [{ col: 0, text: 'alpha' }, { col: 1, type: 'number', operator: 'gt', value: 0 }], sort: null });
  assert.deepEqual(ids(backend), [2]);
  assert.throws(() => backend.setQuery({ filters: [{ col: 0, type: 'regex', text: '[' }], sort: null }), /Invalid regular expression/);
  assert.deepEqual(ids(backend), [2]);
  backend.setQuery({ filters: [{ col: 1, type: 'empty' }], sort: null });
  backend.editCell({ row: 0, col: 1, value: '' });
  assert.deepEqual(ids(backend), [0, 3]);
  backend.setQuery({ filters: [{ col: 99, type: 'empty' }], sort: null });
  assert.equal(ids(backend).length, 5);
});

test('pins are deduplicated and shared by paging, locating, copy, stats, search and export', () => {
  const { backend } = fixture();
  assert.deepEqual(backend.locate(99), { row: 99, index: null });
  assert.deepEqual(backend.locate(1), { row: 1, index: 1 });
  backend.setQuery({ filters: [{ col: 1, type: 'number', operator: 'gte', value: 0 }], sort: { col: 1, direction: -1, numeric: true } });
  assert.deepEqual(backend.pinRows([0, 0, 99, -1, 3]), { rows: [0, 3], visibleRows: [0], total: 3 });
  assert.deepEqual(ids(backend), [0, 2, 1]);
  assert.deepEqual(backend.getPage(0, 5).pinnedRows, [0]);
  assert.deepEqual(backend.getMetadata().pinnedRows, [0]);
  assert.deepEqual(backend.locate(2), { row: 2, index: 1 });
  assert.deepEqual(backend.locate(3), { row: 3, index: null });
  assert.equal(backend.copySelection({ start: 0, count: 2, columns: [1, 0], includeHeaders: true }), 'n\tname\n0\tAlpha\n10\tALPHA');
  assert.deepEqual(backend.computeStats({ start: 0, count: 3, columns: [1] }), { count: 3, numericCount: 3, nonEmptyCount: 3, min: 0, max: 10, sum: 12, average: 4 });
  assert.equal(backend.search({ text: 'alpha', selection: { start: 0, count: 1, columns: [0] } }).total, 1);
  assert.deepEqual(parseCsv(backend.exportView([1, 0])).rows, [['n', 'name'], ['0', 'Alpha'], ['10', 'ALPHA'], ['2', 'beta']]);
  assert.deepEqual(parseCsv(backend.text).rows[1], ['Alpha', '0', 'A']);
  assert.deepEqual(backend.pinRows([]).visibleRows, []);
});

test('cell editing emits serialized documents, tracks markers, supports undo/redo and clears redo on branching', () => {
  const { backend, writes } = fixture('a,b\n1,2\n3,4');
  assert.equal(backend.undo(), null); assert.equal(backend.redo(), null);
  assert.throws(() => backend.editCell({ row: 99, col: 0, value: 'x' }), /Row does not exist/);
  assert.deepEqual(backend.editCell({ row: 0, col: 0, value: '1' }), { value: '1', changes: 0 });
  assert.equal(backend.canUndo, false);
  backend.editCell({ row: 0, col: 0, value: 'quoted,"value"' });
  assert.deepEqual(backend.getPage(0, 1).rows[0].modified, [0]);
  assert.equal(writes.at(-1), 'a,b\n"quoted,""value""",2\n3,4');
  assert.equal(backend.changeCount, 1);
  backend.undo(); assert.equal(backend.text, 'a,b\n1,2\n3,4');
  assert.equal(backend.canRedo, true);
  backend.redo(); assert.equal(backend.changeCount, 1);
  backend.undo(); backend.editCell({ row: 1, col: 3, value: 'extended' });
  assert.equal(backend.redo(), null);
  assert.deepEqual(rows(backend)[1], ['3', '4', '', 'extended']);
  backend.load('a\nnew');
  assert.equal(backend.canUndo, false); assert.equal(backend.canRedo, false);
  assert.equal(backend.changeCount, 0);
});

test('undo history keeps the latest 100 changes', () => {
  const { backend } = fixture('a\n0');
  for (let i = 1; i <= 105; i++) backend.editCell({ row: 0, col: 0, value: `${i}` });
  for (let i = 0; i < 100; i++) assert.ok(backend.undo());
  assert.equal(rows(backend)[0][0], '5'); assert.equal(backend.undo(), null);
  for (let i = 0; i < 100; i++) assert.ok(backend.redo());
  assert.equal(rows(backend)[0][0], '105'); assert.equal(backend.redo(), null);
});

test('paste, range fill and sparse edits resolve visual rows without touching unselected intersections', () => {
  const { backend } = fixture('a,b,n\nx,y,1\nz,w,3\np,q,2');
  backend.setQuery({ filters: [], sort: { col: 2, direction: -1, numeric: true } });
  backend.applyChange({ kind: 'paste', row: 0, columns: [1, 0], text: 'A\t"B\nC"\tignored\nD\tE\nF\tG\noverflow\tignored' });
  assert.deepEqual(rows(backend), [['B\nC', 'A', '3'], ['E', 'D', '2'], ['G', 'F', '1']]);
  backend.undo();
  backend.applyChange({ kind: 'fill', selection: { start: 0, count: 3, columns: [0, 1], cells: [{ row: 0, col: 0 }, { row: 2, col: 1 }, { row: 99, col: 0 }] }, value: 'fill' });
  assert.deepEqual(rows(backend), [['fill', 'w', '3'], ['p', 'q', '2'], ['x', 'fill', '1']]);
  backend.undo();
  backend.applyChange({ kind: 'fill', selection: { start: 0, count: 3, columns: [0], ranges: [{ start: -1, count: 2 }, { start: 2, count: 9 }] }, value: 'ranged' });
  assert.deepEqual(rows(backend).map(r => r[0]), ['ranged', 'p', 'ranged']);
  backend.applyChange({ kind: 'cells', edits: [{ row: 99, col: 0, value: 'ignored' }, { row: 0, col: 4, value: 'new' }, { row: 0, col: 4, value: 'new' }] });
  backend.setQuery({ filters: [], sort: null });
  assert.deepEqual(rows(backend)[0], ['ranged', 'y', '1', '', 'new']);
});

const structuralCases: [string, ChangeOperation, string[], string[][]][] = [
  ['insert rows', { kind: 'insertRows', at: 1, count: 2 }, ['a', 'b'], [['1', '2'], ['', ''], ['', ''], ['3', '4'], ['5', '6']]],
  ['delete rows', { kind: 'deleteRows', rows: [0, 2] }, ['a', 'b'], [['3', '4']]],
  ['move row down', { kind: 'moveRow', row: 0, before: 3 }, ['a', 'b'], [['3', '4'], ['5', '6'], ['1', '2']]],
  ['move row up', { kind: 'moveRow', row: 2, before: 0 }, ['a', 'b'], [['5', '6'], ['1', '2'], ['3', '4']]],
  ['rename header', { kind: 'renameColumn', col: 1, name: 'renamed' }, ['a', 'renamed'], [['1', '2'], ['3', '4'], ['5', '6']]],
  ['insert column', { kind: 'insertColumn', at: 1, name: 'new' }, ['a', 'new', 'b'], [['1', '', '2'], ['3', '', '4'], ['5', '', '6']]],
  ['delete columns', { kind: 'deleteColumns', columns: [0] }, ['b'], [['2'], ['4'], ['6']]],
  ['move column down', { kind: 'moveColumn', col: 0, before: 2 }, ['b', 'a'], [['2', '1'], ['4', '3'], ['6', '5']]],
  ['move column up', { kind: 'moveColumn', col: 1, before: 0 }, ['b', 'a'], [['2', '1'], ['4', '3'], ['6', '5']]],
];
for (const [label, operation, headers, expected] of structuralCases) test(`Orca ${label} preserves content through undo and redo`, () => {
  const { backend, writes } = fixture('a,b\n1,2\n3,4\n5,6');
  const original = backend.text;
  const result = backend.applyChange(operation);
  assert.deepEqual(result.metadata.headers, headers);
  assert.deepEqual(rows(backend), expected);
  const changed = backend.text;
  assert.equal(writes.at(-1), changed);
  assert.ok(backend.canUndo);
  backend.undo(); assert.equal(backend.text, original); assert.equal(backend.changeCount, 0);
  backend.redo(); assert.equal(backend.text, changed);
});

test('structural insertion and deletion retain inserted rows, pins and shifted markers', () => {
  const { backend } = fixture('a,b\n1,2\n3,4\n5,6');
  backend.editCell({ row: 1, col: 1, value: 'edited' }); backend.pinRows([1, 2]);
  backend.applyChange({ kind: 'insertRows', at: 1, count: 1 });
  assert.deepEqual(backend.getPage(0, 9).pinnedRows, [2, 3]);
  assert.deepEqual(backend.getPage(0, 9).rows.find(r => r.id === 2)?.modified, [1]);
  assert.equal(backend.getPage(0, 9).rows.find(r => r.id === 1)?.inserted, true);
  backend.applyChange({ kind: 'insertRows', at: 0, count: 1 });
  assert.deepEqual(backend.getPage(0, 9).rows.filter(r => r.inserted).map(r => r.id), [0, 2]);
  backend.applyChange({ kind: 'deleteRows', rows: [0, 3] });
  assert.deepEqual(backend.getPage(0, 9).pinnedRows, [2]);
  assert.deepEqual(backend.getPage(0, 9).rows.filter(r => r.inserted).map(r => r.id), [1]);
  backend.applyChange({ kind: 'insertColumn', at: 1, name: 'new' });
  backend.applyChange({ kind: 'insertColumn', at: 0, name: 'first' });
  assert.deepEqual(backend.getPage(0, 9).insertedColumns?.sort(), [0, 2]);
  assert.deepEqual(backend.getMetadata().insertedColumns?.sort(), [0, 2]);
});

test('invalid or redundant structural moves preserve document content', () => {
  const operations: ChangeOperation[] = [
    { kind: 'moveRow', row: -1, before: 0 }, { kind: 'moveRow', row: 0, before: 0 }, { kind: 'moveRow', row: 0, before: 1 },
    { kind: 'moveColumn', col: 99, before: 0 }, { kind: 'moveColumn', col: 0, before: 0 }, { kind: 'moveColumn', col: 0, before: 1 },
    { kind: 'deleteRows', rows: [] }, { kind: 'deleteColumns', columns: [] }, { kind: 'renameColumn', col: 99, name: 'ignored' }, { kind: 'renameColumn', col: 0, name: 'a' },
  ];
  for (const operation of operations) {
    const { backend } = fixture('a,b\n1,2'); const original = backend.text;
    backend.applyChange(operation);
    assert.equal(backend.text, original, JSON.stringify(operation));
    assert.equal(backend.changeCount, 0);
  }
});

test('search pages results, limits columns and selected ranges, previews values and rejects unsupported regex', () => {
  const { backend } = fixture('a,b\nmatch,match\nmatch,no\n' + 'match'.repeat(60) + ',match');
  const first = backend.search({ text: 'match', limit: 2 });
  assert.equal(first.total, 5); assert.equal(first.truncated, true); assert.equal(first.matches.length, 2);
  const next = backend.search({ text: 'match', after: { row: 0, col: 0 } });
  assert.deepEqual(next.matches.map(m => [m.row, m.col]), [[0, 1], [1, 0], [2, 0], [2, 1]]);
  assert.equal(next.matches[2].value.length, 200);
  assert.equal(backend.search({ text: 'match', columns: [1], selection: { start: 1, count: 2, columns: [1] } }).total, 1);
  assert.deepEqual(backend.search({ text: '' }), { matches: [], total: 0, truncated: false });
  assert.throws(() => backend.search({ text: '(a)\\1', regex: true }), /Invalid regular expression/);
  assert.throws(() => backend.search({ text: '[', wholeWord: true, regex: true }), /Invalid regular expression/);
});

test('replacement handles no match, empty text, case-sensitive literals, repeated matches and selected columns', () => {
  const { backend } = fixture('a,b\nCat cat tail,cat\nnone,other');
  backend.applyChange({ kind: 'replace', search: { text: 'cat', caseSensitive: true, columns: [0] }, replacement: '$1' });
  assert.deepEqual(rows(backend)[0], ['Cat $1 tail', 'cat']);
  backend.undo();
  backend.applyChange({ kind: 'replace', search: { text: 'cat', columns: [0] }, replacement: '$1' });
  assert.deepEqual(rows(backend)[0], ['$1 $1 tail', 'cat']);
  backend.undo();
  backend.applyChange({ kind: 'replace', search: { text: 'cat', wholeWord: true }, selection: { start: 0, count: 1, columns: [1] }, replacement: 'new' });
  assert.deepEqual(rows(backend)[0], ['Cat cat tail', 'new']);
  for (const search of [{ text: '' }, { text: '', caseSensitive: true }, { text: 'absent', wholeWord: true }]) {
    const before = backend.text;
    backend.applyChange({ kind: 'replace', search, replacement: 'lost' });
    assert.equal(backend.text, before);
  }
});

test('missing and duplicate checks support column scope, limits and continuation cursors', () => {
  const { backend } = fixture('a,b\n,\nvalue,2\nvalue,2\nvalue,3\n, ');
  const missing = backend.check({ kind: 'missing', limit: 1 });
  assert.equal(missing.total, 4); assert.equal(missing.truncated, true);
  assert.deepEqual(missing.issues, [{ row: 0, col: 0, value: '' }]);
  assert.deepEqual(backend.check({ kind: 'missing', after: { row: 0, col: 0 }, columns: [1] }).issues.map(i => [i.row, i.col]), [[0, 1], [4, 1]]);
  assert.deepEqual(backend.check({ kind: 'duplicates' }).issues.map(i => i.row), [2]);
  assert.equal(backend.check({ kind: 'duplicates', columns: [0], limit: 1 }).truncated, true);
  assert.deepEqual(backend.check({ kind: 'duplicates', columns: [0], after: { row: 2 } }).issues.map(i => i.row), [3, 4]);
  assert.equal(backend.check({ kind: 'ragged' }).total, 0);
  backend.editCell({ row: 1, col: 3, value: 'extended' });
  assert.deepEqual(backend.check({ kind: 'ragged' }).issues, [{ row: 1, value: '4' }]);
  assert.equal(backend.check({ kind: 'ragged', after: { row: 1 } }).total, 0);
});

test('distinct counts original values including whitespace, blanks and edits and rejects incomplete oversized sets', () => {
  const { backend } = fixture('a\nx\nx\ny\n \n');
  assert.deepEqual(backend.distinct(0), { total: 3, values: [{ value: 'x', count: 2 }, { value: ' ', count: 1 }, { value: 'y', count: 1 }] });
  backend.editCell({ row: 2, col: 0, value: 'x' });
  assert.equal(backend.distinct(0).values[0].count, 3);
  backend.load('a\n' + Array.from({ length: 5001 }, (_, i) => i).join('\n'));
  assert.throws(() => backend.distinct(0), /5,000 unique values/);
});

test('sparse copy, disjoint range copy and statistics retain requested visual column order', () => {
  const { backend } = fixture('a,b\n1,2\n3,no\n,');
  assert.equal(backend.copySelection({ start: 0, count: 3, columns: [1, 0], ranges: [{ start: 0, count: 1 }, { start: 2, count: 1 }] }), '2\t1\n\t');
  assert.equal(backend.copySelection({ start: 0, count: 3, columns: [1, 0], cells: [{ row: 1, col: 0 }, { row: 0, col: 1 }, { row: 99, col: 0 }] }), '2\t\n\t3');
  assert.deepEqual(backend.computeStats({ start: 0, count: 3, columns: [0, 1] }), { count: 6, numericCount: 3, nonEmptyCount: 4, min: 1, max: 3, sum: 6, average: 2 });
  assert.deepEqual(backend.computeStats({ start: 2, count: 1, columns: [0, 1] }), { count: 2, numericCount: 0, nonEmptyCount: 0, min: null, max: null, sum: 0, average: null });
  assert.equal(backend.computeStats({ start: 0, count: 3, columns: [0], cells: [{ row: 1, col: 0 }, { row: 99, col: 0 }] }).sum, 3);
});

test('Text pages use source order and logical multiline records independently of table sorting and filters', () => {
  const { backend } = fixture('a,b\r\n"first\nline",2\r\nlast,1\r\n');
  backend.setQuery({ filters: [{ col: 1, text: '1' }], sort: { col: 1, direction: -1, numeric: true } });
  const page = backend.getTextPage(0, 10);
  assert.equal(page.total, 3); assert.equal(page.count, 3);
  assert.equal(page.text, 'a,b\r\n"first\nline",2\r\nlast,1');
  assert.equal(backend.getTextPage(-1, 1).start, 0);
  assert.equal(backend.getTextPage(99, 10).count, 0);
  assert.equal(backend.getTextPage(0, -1).count, 0);
  const edited = backend.applyTextEdit({ start: 1, count: 1, revision: page.revision, text: '"new\n""quoted""",3' });
  assert.equal(edited.before, '"first\nline",2');
  assert.equal(edited.page.text, '"new\n""quoted""",3');
  assert.ok(edited.page.revision > page.revision);
  backend.setQuery({ filters: [], sort: null });
  assert.deepEqual(rows(backend), [['new\n"quoted"', '3'], ['last', '1']]);
  backend.undo(); assert.equal(backend.getTextPage(1, 1).text, '"first\nline",2');
  backend.redo(); assert.equal(backend.getTextPage(1, 1).text, '"new\n""quoted""",3');
});

test('invalid Text quotes report a draft error without changing data or undo state', () => {
  const { backend, writes } = fixture('a,b\n1,2');
  const original = backend.text;
  const result = backend.applyTextEdit({ start: 1, count: 1, revision: backend.getTextPage(1, 1).revision, text: '"unfinished,2' });
  assert.match(result.error!, /Unclosed double quote/);
  assert.equal(result.page.draftError, result.error);
  assert.equal(backend.text, original); assert.equal(backend.canUndo, false);
  assert.deepEqual(writes, []);
});

test('Text block replacement updates headers and column width, permits headerless blocks and empty documents', () => {
  const { backend } = fixture('a,b\n1,2\n3,4');
  const page = backend.getTextPage(0, 2);
  backend.applyTextEdit({ start: 0, count: 2, revision: page.revision, text: 'first,second,third\n5,6,7' });
  assert.deepEqual(backend.getMetadata().headers, ['first', 'second', 'third']);
  assert.deepEqual(rows(backend), [['5', '6', '7'], ['3', '4', '']]);
  backend.undo(); assert.deepEqual(backend.getMetadata().headers, ['a', 'b']);
  backend.setHasHeader(false);
  backend.applyTextEdit({ start: 1, count: 1, revision: backend.getTextPage(1, 1).revision, text: 'new,record' });
  assert.deepEqual(rows(backend)[1], ['new', 'record']);
  backend.applyTextEdit({ start: 0, count: 99, revision: backend.getTextPage(0, 1).revision, text: '' });
  assert.deepEqual(rows(backend), []);
  assert.equal(backend.text, '');
});

test('export preserves BOM, delimiter and trailing newline while selecting sorted filtered visible columns', () => {
  const { backend } = fixture('\ufeffname;n;extra\r\na;2;x\r\nb;1;y\r\nc;3;z\r\n');
  const original = backend.text;
  backend.setQuery({ filters: [{ col: 1, type: 'number', operator: 'lte', value: 2 }], sort: { col: 1, direction: 1, numeric: true } });
  assert.equal(backend.exportView([1, 0]), '\ufeffn;name\r\n1;b\r\n2;a\r\n');
  assert.equal(backend.text, original); assert.equal(backend.canUndo, false);
  backend.setHasHeader(false);
  assert.equal(parseCsv(backend.exportView([99, 0])).rows[0][0], '');
  const { backend: empty } = fixture('');
  assert.equal(empty.exportView([]), '');
});
