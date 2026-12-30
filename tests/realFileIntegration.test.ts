import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import { CsvFile } from '../src/engine/CsvFile';
import { CsvBackend } from '../src/orca/CsvBackend';
import type { ChangeOperation, Query } from '../src/protocol';

const HEADERS = ['ID', 'group', 'rank', 'name', 'notes', 'url', 'amount'];
const LONG_TEXT = 'Long Unicode 雪🙂, comma; and URL https://example.com/data?q=1&x=2 '.repeat(100);
const RECORDS = [
  ['r0', 'B', '2', 'cat', 'first line\r\nsecond, line\twith "quotes"', 'https://example.com/a?q=1&x=2', '0'],
  ['r1', 'A', '10', 'catalog', LONG_TEXT, 'https://例子.example/雪?q=hello%20world', ''],
  ['r2', 'A', '2', 'CAT cat', 'literal\ttab and comma, stay in one cell', 'https://example.com/#fragment', '-2.5'],
  ['r3', '', '', 'cat-dog', '雪🙂 café e\u0301', '', '1e2'],
  ['r4', 'A', '0', 'Cat', 'LF inside\na quoted cell', 'https://example.com/zero', '  '],
];
type Table = { headers: string[]; rows: string[][] };

async function withFixture(delimiter: string, run: (context: { directory: string; path: string; bytes: Buffer }) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'neat-csv-real-files-'));
  const path = join(directory, delimiter === '\t' ? 'tab-delimited.csv' : 'complex.csv');
  // Write actual bytes independently of either engine codec. Quoting every field
  // also lets unchanged saves prove preservation of the original CSV spelling.
  const raw = '\ufeff' + [HEADERS, ...RECORDS]
    .map(row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join(delimiter))
    .join('\r\n') + '\r\n';
  const bytes = Buffer.from(raw, 'utf8');
  try {
    await writeFile(path, bytes);
    await run({ directory, path, bytes });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function withFile<T>(path: string, run: (file: CsvFile) => Promise<T>): Promise<T> {
  const file = new CsvFile(path);
  try {
    await file.open();
    await file.search({ text: 'wait-for-complete-index' });
    return await run(file);
  } finally {
    await file.dispose();
  }
}

async function diskTable(file: CsvFile): Promise<Table> {
  const total = (await file.page(0, 0)).total;
  const rows: string[][] = [];
  // Single-record pages retrieve full cells rather than 4 KiB UI previews.
  for (let i = 0; i < total; i++) rows.push((await file.page(i, 1)).rows[0].values);
  const headerPage = await file.textPage(0, 1);
  const headers = parse(headerPage.text, { delimiter: headerPage.delimiter, bom: true })[0] as string[];
  return { headers, rows };
}

function memoryTable(backend: CsvBackend): Table {
  const rows: string[][] = [];
  const total = backend.getPage(0, 0).total;
  for (let i = 0; i < total; i++) rows.push(backend.getPage(i, 1).rows[0].values);
  return { headers: backend.getMetadata().headers, rows };
}

async function assertReopened(path: string, expected: Table) {
  await withFile(path, async file => assert.deepEqual(await diskTable(file), expected));
}

for (const delimiter of [',', '\t']) test(`real ${JSON.stringify(delimiter)}-delimited .csv bytes open identically in both engines and survive disk round trips`, async () => {
  await withFixture(delimiter, async ({ directory, path, bytes }) => {
    assert.deepEqual((await readFile(path)).subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));
    const backend = new CsvBackend();
    const metadata = backend.load((await readFile(path)).toString('utf8'));
    assert.equal(metadata.delimiter, delimiter);
    assert.equal(metadata.newline, '\r\n');
    assert.equal(metadata.bytes, bytes.length);
    assert.deepEqual(memoryTable(backend), { headers: HEADERS, rows: RECORDS });
    assert.ok(memoryTable(backend).rows[1][4].length > 4096);
    await withFile(path, async file => {
      assert.deepEqual(await diskTable(file), { headers: HEADERS, rows: RECORDS });
      const unchanged = join(directory, 'unchanged.csv');
      await file.save(unchanged);
      assert.deepEqual(await readFile(unchanged), bytes);
      await assertReopened(unchanged, { headers: HEADERS, rows: RECORDS });
    });
    const orcaExport = join(directory, 'orca-roundtrip.csv');
    await writeFile(orcaExport, backend.exportView(HEADERS.map((_, i) => i)), 'utf8');
    await assertReopened(orcaExport, { headers: HEADERS, rows: RECORDS });
    assert.deepEqual(await readFile(path), bytes);
  });
});

test('real CsvFile multicolumn sorting and whole-word replacement save atomically without reordering source records', async () => {
  await withFixture(',', async ({ directory, path, bytes }) => {
    await chmod(path, 0o640);
    await withFile(path, async file => {
      const query: Query = { filters: [], sort: null, sorts: [{ col: 1, direction: 1, numeric: false }, { col: 2, direction: -1, numeric: 'auto' }] };
      await file.query(query);
      assert.deepEqual((await diskTable(file)).rows.map(r => r[0]), ['r1', 'r2', 'r4', 'r0', 'r3']);
      const search = { text: 'cat', wholeWord: true, columns: [3] };
      assert.deepEqual((await file.search(search)).matches.map(m => [m.row, m.col]), [[0, 3], [2, 3], [3, 3], [4, 3]]);
      assert.deepEqual((await file.search({ ...search, caseSensitive: true })).matches.map(m => m.row), [0, 2, 3]);
      const changed = await file.change({ kind: 'replace', search, replacement: '$1' });
      assert.equal((await file.search({ text: '$1', columns: [3] })).total, 4);
      await file.restore(changed.before);
      assert.equal((await file.search(search)).total, 4);
      await file.restore(changed.after);
      await file.query(query);
      const expected = RECORDS.map(row => [...row]);
      expected[0][3] = '$1'; expected[2][3] = '$1 $1'; expected[3][3] = '$1-dog'; expected[4][3] = '$1';
      assert.deepEqual(await readFile(path), bytes);
      const originalHandle = await open(path, 'r');
      try {
        const originalInode = (await originalHandle.stat()).ino;
        await file.save();
        // The old descriptor must still see the complete old document: overwrite
        // commits by rename rather than exposing a truncated/in-place update.
        assert.deepEqual(await originalHandle.readFile(), bytes);
        assert.notEqual((await stat(path)).ino, originalInode);
        assert.equal((await stat(path)).mode & 0o777, 0o640);
        assert.equal((await readFile(path)).subarray(0, 3).toString('hex'), 'efbbbf');
        await assertReopened(path, { headers: HEADERS, rows: expected });
        assert.deepEqual((await diskTable(file)).rows, expected);
        assert.equal(file.changes, 0);
        assert.deepEqual(await readdir(directory), ['complex.csv']);
      } finally {
        await originalHandle.close();
      }
    });
  });
});

test('real structural transactions preserve every field through both histories and independent saved files', async () => {
  await withFixture(',', async ({ directory, path, bytes }) => {
    const backend = new CsvBackend();
    backend.load((await readFile(path)).toString('utf8'));
    await withFile(path, async file => {
      const inserted = ['new', 'N', '0', 'new cat', 'inserted, multiline\n雪\t"value"', 'https://example.com/new', '0'];
      const operations: ChangeOperation[] = [
        { kind: 'insertRows', at: 2, count: 1 },
        { kind: 'cells', edits: inserted.map((value, col) => ({ row: 2, col, value })) },
        { kind: 'moveRow', row: 5, before: 1 },
        { kind: 'deleteRows', rows: [2] },
        { kind: 'insertColumn', at: 4, name: 'status' },
        { kind: 'fill', selection: { start: 0, count: 5, columns: [4] }, value: 'ok' },
        { kind: 'moveColumn', col: 6, before: 0 },
        { kind: 'deleteColumns', columns: [2] },
        { kind: 'renameColumn', col: 3, name: 'display name' },
      ];
      const history: { before: string; after: string }[] = [];
      const snapshots = [await diskTable(file)];
      for (const operation of operations) {
        history.push(await file.change(operation)); backend.applyChange(operation);
        const table = await diskTable(file);
        assert.deepEqual(memoryTable(backend), table, operation.kind);
        snapshots.push(table);
        assert.deepEqual(await readFile(path), bytes, `${operation.kind} must remain unsaved`);
      }
      const expected: Table = {
        headers: ['url', 'ID', 'rank', 'display name', 'status', 'notes', 'amount'],
        rows: [RECORDS[0], RECORDS[4], inserted, RECORDS[2], RECORDS[3]]
          .map(r => [r[5], r[0], r[2], r[3], 'ok', r[4], r[6]]),
      };
      assert.deepEqual(snapshots.at(-1), expected);
      for (let i = history.length - 1; i >= 0; i--) {
        await file.restore(history[i].before); assert.ok(backend.undo());
        assert.deepEqual(await diskTable(file), snapshots[i], `disk Undo ${i}`);
        assert.deepEqual(memoryTable(backend), snapshots[i], `memory Undo ${i}`);
      }
      assert.equal(file.changes, 0); assert.equal(backend.changeCount, 0);
      for (let i = 0; i < history.length; i++) {
        await file.restore(history[i].after); assert.ok(backend.redo());
        assert.deepEqual(await diskTable(file), snapshots[i + 1], `disk Redo ${i}`);
        assert.deepEqual(memoryTable(backend), snapshots[i + 1], `memory Redo ${i}`);
      }
      const diskOutput = join(directory, 'vscode-edited.csv');
      const orcaOutput = join(directory, 'orca-edited.csv');
      await file.save(diskOutput);
      await writeFile(orcaOutput, backend.exportView(expected.headers.map((_, col) => col)), 'utf8');
      await assertReopened(diskOutput, expected);
      await assertReopened(orcaOutput, expected);
      assert.deepEqual(await readFile(path), bytes);
    });
  });
});

test('Orca reads actual CSV bytes, edits a sorted filtered selection, undoes/redoes and writes an export CsvFile can reopen losslessly', async () => {
  await withFixture(',', async ({ directory, path, bytes }) => {
    const writes: string[] = [];
    const backend = new CsvBackend(text => writes.push(text));
    backend.load((await readFile(path)).toString('utf8'));
    await withFile(path, async file => {
      const query: Query = { filters: [{ col: 1, type: 'values', values: ['A'] }], sort: null, sorts: [{ col: 1, direction: 1, numeric: false }, { col: 2, direction: -1, numeric: true }] };
      await file.query(query); backend.setQuery(query);
      assert.deepEqual(memoryTable(backend).rows.map(r => r[0]), ['r1', 'r2', 'r4']);
      const operations: ChangeOperation[] = [
        { kind: 'paste', row: 1, columns: [3, 4], text: 'cat\t"pasted, text\n雪\twith ""quotes"""' },
        { kind: 'replace', search: { text: 'cat', wholeWord: true, columns: [3] }, selection: { start: 0, count: 3, columns: [3], cells: [{ row: 1, col: 3 }, { row: 2, col: 3 }] }, replacement: '$1' },
      ];
      for (const operation of operations) {
        const before = memoryTable(backend);
        const change = await file.change(operation); backend.applyChange(operation);
        const after = memoryTable(backend);
        assert.deepEqual(after, await diskTable(file));
        backend.undo(); await file.restore(change.before);
        await file.query(query);
        assert.deepEqual(memoryTable(backend), before);
        backend.redo(); await file.restore(change.after);
        await file.query(query);
        assert.deepEqual(memoryTable(backend), after);
      }
      backend.editCell({ row: 1, col: 4, value: LONG_TEXT + '\nfinal edit 雪🙂' });
      await file.edit({ row: 1, col: 4, value: LONG_TEXT + '\nfinal edit 雪🙂' });
      const expectedRows = [
        ['r1', 'catalog', LONG_TEXT + '\nfinal edit 雪🙂', ''],
        ['r2', '$1', 'pasted, text\n雪\twith "quotes"', '-2.5'],
        ['r4', '$1', RECORDS[4][4], '  '],
      ];
      const columns = [0, 3, 4, 6];
      const output = join(directory, 'filtered-export.csv');
      const outputText = backend.exportView(columns);
      await writeFile(output, Buffer.from(outputText, 'utf8'));
      assert.ok(outputText.startsWith('\ufeff')); assert.ok(outputText.endsWith('\r\n'));
      await assertReopened(output, { headers: ['ID', 'name', 'notes', 'amount'], rows: expectedRows });
      const vscodeOutput = join(directory, 'vscode-filtered-export.csv');
      await file.save(vscodeOutput, { edits: true, sort: true, filters: true, columns });
      await assertReopened(vscodeOutput, { headers: ['ID', 'name', 'notes', 'amount'], rows: expectedRows });
      assert.deepEqual(await readFile(path), bytes);
      assert.ok(writes.length > 0);
      assert.equal(writes.at(-1), backend.text);
      const fullOutput = join(directory, 'orca-full-document.csv');
      await writeFile(fullOutput, writes.at(-1)!, 'utf8');
      const expectedFull = RECORDS.map(r => [...r]);
      expectedFull[1][4] = LONG_TEXT + '\nfinal edit 雪🙂';
      expectedFull[2][3] = '$1'; expectedFull[2][4] = 'pasted, text\n雪\twith "quotes"'; expectedFull[4][3] = '$1';
      await assertReopened(fullOutput, { headers: HEADERS, rows: expectedFull });
    });
  });
});

test('a failed real-file encoding save leaves both source and existing destination intact and removes temporary files', async () => {
  await withFixture(',', async ({ directory, path, bytes }) => {
    const destination = join(directory, 'existing.csv');
    const sentinel = Buffer.from('existing,data\r\nkeep,me\r\n');
    await writeFile(destination, sentinel);
    await withFile(path, async file => {
      await file.edit({ row: 0, col: 3, value: 'unsaved 雪🙂' });
      await assert.rejects(file.save(destination, { edits: true, sort: false, filters: false, encoding: 'ascii' }), /cannot be saved as ascii/);
      assert.deepEqual(await readFile(path), bytes);
      assert.deepEqual(await readFile(destination), sentinel);
      assert.deepEqual((await readdir(directory)).sort(), ['complex.csv', 'existing.csv']);
      assert.equal((await file.page(0, 1)).rows[0].values[3], 'unsaved 雪🙂');
      await file.save(destination);
      const expected = RECORDS.map(r => [...r]); expected[0][3] = 'unsaved 雪🙂';
      await assertReopened(destination, { headers: HEADERS, rows: expected });
      assert.deepEqual(await readFile(path), bytes);
    });
  });
});
