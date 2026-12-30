import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CsvFile } from '../src/engine/CsvFile';
import { CsvBackend } from '../src/orca/CsvBackend';
import { serializeCsv } from '../src/orca/csvCodec';
import type { Query, SearchOptions, SortSpec } from '../src/protocol';

async function engines(rows: string[][], run: (file: CsvFile, backend: CsvBackend) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'csv-parity-'));
  const path = join(directory, 'input.csv');
  const source = serializeCsv([['key', 'secondary', 'id'], ...rows], ',', '\n');
  await writeFile(path, source);
  const file = new CsvFile(path);
  const backend = new CsvBackend();
  try {
    await file.open();
    // Search waits for the complete chunked index before queries become available.
    await file.search({ text: 'index-ready' });
    backend.load(source);
    await run(file, backend);
    assert.equal(await readFile(path, 'utf8'), source, 'queries and edits never write the source');
  } finally {
    await file.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}

const sortRows = [
  ['10', '2', 'ten'], ['2', '2', 'two'], ['', '3', 'empty'],
  ['0', '2', 'zero'], ['  ', '1', 'spaces'], ['2', '1', 'two-first'],
];
for (const numeric of ['auto', true, false] as const) {
  for (const direction of [1, -1] as const) {
    for (const multi of [false, true]) {
      test(`both engines sort ${numeric} ${direction} ${multi ? 'multiple columns' : 'one column'} with blanks last and zero present`, async () => {
        await engines(sortRows, async (file, backend) => {
          const sorts: SortSpec[] = [{ col: 0, direction, numeric }, ...(multi ? [{ col: 1, direction: 1 as const, numeric: true }] : [])];
          const query: Query = { filters: [], sort: multi ? { col: 2, direction: -1, numeric: false } : sorts[0], ...(multi ? { sorts } : {}) };
          await file.query(query); backend.setQuery(query);
          const expected = numeric === false
            ? direction === 1 ? [3, 0, ...(multi ? [5, 1] : [1, 5])] : [...(multi ? [5, 1] : [1, 5]), 0, 3]
            : direction === 1 ? [3, ...(multi ? [5, 1] : [1, 5]), 0] : [0, ...(multi ? [5, 1] : [1, 5]), 3];
          expected.push(...(multi ? [4, 2] : [2, 4]));
          assert.deepEqual((await file.page(0, 20)).rows.map(r => r.id), expected);
          assert.deepEqual(backend.getPage(0, 20).rows.map(r => r.id), expected);
          await file.query({ filters: [], sort: null, sorts: [] });
          backend.setQuery({ filters: [], sort: null, sorts: [] });
          assert.deepEqual(backend.getPage(0, 20).rows.map(r => r.values), sortRows);
          assert.deepEqual((await file.page(0, 20)).rows.map(r => r.values), sortRows);
        });
      });
    }
  }
}

test('Auto scans the whole original column, including filtered rows and values beyond its first 500 rows', async () => {
  const rows = Array.from({ length: 505 }, (_, i) => [i === 0 ? '10' : '2', 'keep', `${i}`]);
  rows.push(['text', 'hidden', 'last']);
  await engines(rows, async (file, backend) => {
    const query: Query = { filters: [{ col: 1, text: 'keep' }], sort: { col: 0, direction: 1, numeric: 'auto' } };
    await file.query(query); backend.setQuery(query);
    assert.equal((await file.page(0, 1)).rows[0].id, 0);
    const fileIds = [...(await file.page(0, 500)).rows, ...(await file.page(500, 500)).rows].map(r => r.id);
    assert.deepEqual(backend.getPage(0, 600).rows.map(r => r.id), fileIds);
  });
});

test('Text sorting preserves case, leading zeros and stable ties, and Number sorts invalid values last', async () => {
  await engines([['a', '', '0'], ['A', '', '1'], ['02', '', '2'], ['2', '', '3'], ['z', '', '4'], ['', '', '5']], async (file, backend) => {
    for (const numeric of [false, true, 'auto'] as const) {
      for (const direction of [1, -1] as const) {
        const query: Query = { filters: [], sort: { col: 0, direction, numeric } };
        await file.query(query); backend.setQuery(query);
        assert.deepEqual(backend.getPage(0, 20).rows.map(r => r.id), (await file.page(0, 20)).rows.map(r => r.id));
      }
    }
  });
});

test('Number and Auto accept finite decimal/scientific notation and reject hex, infinity and overflow consistently', async () => {
  await engines([
    ['0x10', '', 'hex'], ['Infinity', '', 'infinity'], ['1e309', '', 'overflow'],
    ['  -2.5 ', '', 'negative'], ['.5', '', 'fraction'], ['1e2', '', 'exponent'],
    ['+0', '', 'zero'], ['', '', 'blank'], ['2.', '', 'decimal'],
  ], async (file, backend) => {
    for (const numeric of [true, 'auto'] as const) {
      for (const direction of [1, -1] as const) {
        const query: Query = { filters: [], sort: { col: 0, direction, numeric } };
        await file.query(query); backend.setQuery(query);
        const expected = (await file.page(0, 20)).rows.map(r => r.id);
        assert.deepEqual(backend.getPage(0, 20).rows.map(r => r.id), expected);
        if (numeric === true) assert.deepEqual(expected, direction === 1 ? [3, 6, 4, 8, 5, 0, 1, 2, 7] : [5, 8, 4, 6, 3, 0, 1, 2, 7]);
      }
    }
    const selection = { start: 0, count: 9, columns: [0] };
    assert.deepEqual(backend.computeStats(selection), await file.stats(0, 9, [0]));
  });
});

const searchRows = [
  ['cat', 'Cat cat', '0'], ['catalog', 'bobcat', '1'], ['CAT!', 'cat_cat', '2'],
  ['a.b', 'aXb', '3'], ['cat-dog', 'dog', '4'], ['cat2', 'cat', '5'],
];
const searchCases: { label: string; options: SearchOptions; hits: [number, number][] }[] = [
  { label: 'plain substring', options: { text: 'cat' }, hits: [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [2, 1], [4, 0], [5, 0], [5, 1]] },
  { label: 'case-sensitive whole word', options: { text: 'cat', wholeWord: true, caseSensitive: true }, hits: [[0, 0], [0, 1], [4, 0], [5, 1]] },
  { label: 'case-insensitive whole word', options: { text: 'cat', wholeWord: true }, hits: [[0, 0], [0, 1], [2, 0], [4, 0], [5, 1]] },
  { label: 'escaped punctuation', options: { text: 'a.b', wholeWord: true }, hits: [[3, 0]] },
  { label: 'regex alternation wrapped as a group', options: { text: 'cat|dog', regex: true, wholeWord: true }, hits: [[0, 0], [0, 1], [2, 0], [4, 0], [4, 1], [5, 1]] },
  { label: 'case-sensitive regex', options: { text: 'C(AT|at)', regex: true, wholeWord: true, caseSensitive: true }, hits: [[0, 1], [2, 0]] },
];
for (const { label, options, hits } of searchCases) {
  test(`both engines find ${label} and replace with matching scope`, async () => {
    await engines(searchRows, async (file, backend) => {
      const search = { ...options, columns: [0, 1] };
      assert.deepEqual((await file.search(search)).matches.map(m => [m.row, m.col]), hits);
      assert.deepEqual(backend.search(search).matches.map(m => [m.row, m.col]), hits);
      const replacement = options.regex ? 'FOUND' : '$1';
      const change = await file.change({ kind: 'replace', search, replacement });
      backend.applyChange({ kind: 'replace', search, replacement });
      assert.deepEqual(backend.getPage(0, 20).rows.map(r => r.values), (await file.page(0, 20)).rows.map(r => r.values));
      if (!options.regex) assert.equal(backend.getPage(0, 1).rows[0].values.some(v => v.includes('$1')), label === 'escaped punctuation' ? false : true);
      backend.undo(); await file.restore(change.before);
      assert.deepEqual(backend.getPage(0, 20).rows.map(r => r.values), searchRows);
    });
  });
}

test('regex replacement captures expand while plain whole-word replacement protects all dollar tokens', async () => {
  await engines([['cat dog cat', 'cat', '0']], async (file, backend) => {
    for (const regex of [false, true]) {
      const search: SearchOptions = { text: regex ? '(cat)' : 'cat', regex, wholeWord: true };
      const replacement = regex ? '$1!' : '$1 $$ $&';
      const change = await file.change({ kind: 'replace', search, replacement });
      backend.applyChange({ kind: 'replace', search, replacement });
      const expected = regex ? 'cat! dog cat!' : '$1 $$ $& dog $1 $$ $&';
      assert.equal(backend.getPage(0, 1).rows[0].values[0], expected);
      assert.equal((await file.page(0, 1)).rows[0].values[0], expected);
      backend.undo(); await file.restore(change.before);
    }
  });
});

test('whole-word search and replacement resolve sparse coordinates through sorted and filtered views', async () => {
  await engines(searchRows, async (file, backend) => {
    const query: Query = { filters: [{ col: 2, type: 'number', operator: 'gte', value: 2 }], sort: { col: 2, direction: -1, numeric: true } };
    await file.query(query); backend.setQuery(query);
    const selection = { start: 0, count: 4, columns: [0, 1], cells: [{ row: 0, col: 1 }, { row: 3, col: 0 }] };
    const search: SearchOptions = { text: 'cat', wholeWord: true, selection };
    assert.deepEqual(backend.search(search).matches.map(m => [m.row, m.col]), [[2, 0], [5, 1]]);
    assert.deepEqual((await file.search(search)).matches.map(m => [m.row, m.col]), [[2, 0], [5, 1]]);
    await file.change({ kind: 'replace', search, selection, replacement: '$1' });
    backend.applyChange({ kind: 'replace', search, selection, replacement: '$1' });
    assert.deepEqual(backend.getPage(0, 20).rows.map(r => r.values), (await file.page(0, 20)).rows.map(r => r.values));
  });
});
