import test from 'node:test';
import assert from 'node:assert/strict';
import { detectDelimiter, detectNewline, formatCell, parseClipboardGrid, parseCsv, serializeCsv, serializeRecord } from '../src/orca/csvCodec';

for (const delimiter of [',', '\t', ';', '|']) {
  for (const newline of ['\n', '\r\n', '\r']) {
    test(`CSV round trips RFC 4180 fields with ${JSON.stringify(delimiter)} and ${JSON.stringify(newline)}`, () => {
      const rows = [['name', 'description', 'number'], ['雪', `contains${delimiter}delimiter`, '0'], ['a"b', `line${newline}one${newline}two`, ''], ['', '  spaces  ', '3']];
      const raw = serializeCsv(rows, delimiter, newline, { hasBom: true, trailingNewline: true });
      const parsed = parseCsv(raw);
      assert.deepEqual(parsed.rows, rows);
      assert.equal(parsed.hasBom, true);
      assert.equal(parsed.trailingNewline, true);
      assert.equal(parsed.delimiter, delimiter);
      assert.equal(parsed.newline, newline);
      // Explicit newline selection controls output even when a field contains another newline style.
      assert.equal(serializeCsv(parsed.rows, delimiter, newline, parsed), raw);
    });
  }
}

test('empty inputs, BOM-only input, blank records and trailing delimiters stay distinct', () => {
  assert.deepEqual(parseCsv('').rows, []);
  assert.equal(parseCsv('\ufeff').hasBom, true);
  assert.deepEqual(parseCsv('\n').rows, [['']]);
  assert.deepEqual(parseCsv('a,b,\n\n1,2,').rows, [['a', 'b', ''], [''], ['1', '2', '']]);
  assert.equal(parseCsv('a,b').trailingNewline, false);
  assert.equal(serializeCsv([], ',', '\n'), '');
  assert.equal(serializeCsv([], ',', '\n', { hasBom: true, trailingNewline: true }), '\ufeff');
});

test('delimiter detection ignores quoted punctuation, escaped quotes and multiline fields', () => {
  assert.equal(detectDelimiter('"a,b";"c|d"\n"x""y\nz";q\n'), ';');
  assert.equal(detectDelimiter(' \n\r\n'), ',');
  assert.equal(detectDelimiter('only one field'), ',');
  assert.equal(detectDelimiter('a;b;c\n' + 'x;y;z\n'.repeat(40)), ';');
  assert.equal(detectDelimiter('a,b\n' + '1,2\n'.repeat(30) + 'a;b;c\n'.repeat(30)), ',');
  assert.deepEqual(parseCsv('a;b\n1;2', ',').rows, [['a;b'], ['1;2']]);
});

test('newline detection handles each ending, no ending and the 64 KiB sample boundary', () => {
  for (const newline of ['\r', '\n', '\r\n']) assert.equal(detectNewline(`a${newline}b`), newline);
  assert.equal(detectNewline('abc'), '\n');
  assert.equal(detectNewline('a\nb\rc'), '\n');
  assert.equal(detectNewline('a\rb\nc'), '\r');
  assert.equal(detectNewline('x'.repeat(65536) + '\r\n'), '\n');
});

test('serialization only quotes delimiter, quote and newline characters and preserves Unicode', () => {
  assert.equal(formatCell(' plain 雪 ', ','), ' plain 雪 ');
  assert.equal(formatCell('a,b', ','), '"a,b"');
  assert.equal(formatCell('a"b', ','), '"a""b"');
  assert.equal(formatCell('a\rb', ','), '"a\rb"');
  assert.equal(serializeRecord(['a\nb', '', '0'], ','), '"a\nb",,0');
  assert.equal(serializeCsv([['a'], ['b']], ',', '\r'), 'a\rb');
});

test('clipboard parsing uses tabs, preserves comma literals, quoted tabs and multiline cells', () => {
  assert.deepEqual(parseClipboardGrid(''), [['']]);
  assert.deepEqual(parseClipboardGrid('\ufeff'), [['']]);
  assert.deepEqual(parseClipboardGrid('a,b\t"line\none"\r\n"a\tb"\t"say ""hi"""\r\n'), [['a,b', 'line\none'], ['a\tb', 'say "hi"']]);
});
