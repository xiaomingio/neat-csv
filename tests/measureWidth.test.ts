import test from 'node:test';
import assert from 'node:assert/strict';
import { DENSITY_ROW_HEIGHT, MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH, measureColumnP95Width } from '../src/webview/measureWidth';
import type { RowDensity } from '../src/webview/measureWidth';

for (const density of ['comfortable', 'compact', 'ultra'] as const) {
  test(`column width ${density} respects minimum, maximum and empty content`, () => {
    const empty = measureColumnP95Width('', ['', ' ', '\t', '\n'], density);
    assert.equal(empty.hasContent, false);
    assert.ok(empty.width >= MIN_COLUMN_WIDTH[density]);
    assert.equal(measureColumnP95Width('', ['x'.repeat(1000)], density).width, MAX_COLUMN_WIDTH[density]);
    assert.equal(measureColumnP95Width('', ['0'], density).hasContent, true);
    assert.equal(measureColumnP95Width('', ['0'], density).width, empty.width);
  });
}

test('density contracts expose three row heights and 400/480/560 pixel width caps', () => {
  assert.deepEqual(DENSITY_ROW_HEIGHT, { comfortable: 36, compact: 28, ultra: 22 });
  assert.deepEqual(MIN_COLUMN_WIDTH, { comfortable: 72, compact: 64, ultra: 56 });
  assert.deepEqual(MAX_COLUMN_WIDTH, { comfortable: 560, compact: 480, ultra: 400 });
});

test('compact header reserves 76 pixels for controls and rounds measured widths up', () => {
  assert.deepEqual(measureColumnP95Width('a', []), { width: 84, hasContent: false });
  assert.deepEqual(measureColumnP95Width('abcd', []), { width: 106, hasContent: false });
  assert.equal(measureColumnP95Width('', []).width, 76);
  assert.equal(measureColumnP95Width('x'.repeat(1000), []).width, 320);
  assert.equal(measureColumnP95Width('x'.repeat(1000), [], 'ultra').width, 280);
  assert.equal(measureColumnP95Width('x'.repeat(1000), [], 'comfortable').width, 360);
});

test('P95 ignores rare outliers but includes values at the percentile boundary', () => {
  const ordinary = 'x'.repeat(10);
  const large = 'x'.repeat(1000);
  assert.equal(measureColumnP95Width('', [...Array<string>(96).fill(ordinary), ...Array<string>(4).fill(large)]).width, 93);
  assert.equal(measureColumnP95Width('', [...Array<string>(95).fill(ordinary), ...Array<string>(5).fill(large)]).width, 480);
  assert.equal(measureColumnP95Width('', [large, ...Array<string>(99).fill(ordinary)]).width, 93);
  assert.equal(measureColumnP95Width('', [' '.repeat(100), ...Array<string>(100).fill(ordinary)]).width, 93);
});

test('sampling is bounded at 160 values and samples the column rather than just its leading rows', () => {
  const values = Array<string>(320).fill('short');
  // Odd positions are outside the evenly spaced sample.
  for (let i = 1; i < values.length; i += 2) values[i] = 'x'.repeat(1000);
  assert.equal(measureColumnP95Width('', values).width, 76);
  // Rows deep into the sampled column affect its percentile.
  for (let i = 240; i < 320; i += 2) values[i] = 'x'.repeat(40);
  assert.equal(measureColumnP95Width('', values).width, 318);
  assert.equal(measureColumnP95Width('', []).hasContent, false);
});

test('only the first physical line contributes and density controls padding and character clamps', () => {
  const expected: Record<RowDensity, number> = { comfortable: 99, compact: 93, ultra: 87 };
  for (const density of ['comfortable', 'compact', 'ultra'] as const) {
    assert.equal(measureColumnP95Width('', ['x'.repeat(10) + '\r\n' + 'x'.repeat(1000)], density).width, expected[density]);
    assert.equal(measureColumnP95Width('', ['x'.repeat(10) + '\n' + 'x'.repeat(1000)], density).width, expected[density]);
  }
});

test('browser canvas measurement applies cell/header fonts and caches the measurement context', async () => {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const fonts: string[] = [];
  let calls = 0;
  const ctx = {
    font: '',
    measureText(text: string) { fonts.push(this.font); return { width: text.length * 4 }; },
  };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement(tag: string) {
      assert.equal(tag, 'canvas'); calls++;
      return { getContext(kind: string) { assert.equal(kind, '2d'); return ctx; } };
    },
  } });
  try {
    // A separate module instance is needed because the no-DOM fallback is cached.
    const module = await import(`../src/webview/measureWidth.ts?canvas=${Date.now()}`) as typeof import('../src/webview/measureWidth');
    assert.deepEqual(module.measureColumnP95Width('title', ['x'.repeat(30)], 'comfortable', 'Test Font'), { width: 144, hasContent: true });
    module.measureColumnP95Width('title', ['x'.repeat(30)], 'ultra');
    assert.equal(calls, 1);
    assert.deepEqual(fonts.slice(0, 2), ['400 13px Test Font', '600 13px Test Font']);
    assert.match(fonts[2], /^400 12px system-ui/);
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('a browser without a Canvas 2D context uses the same stable fallback as headless Node', async () => {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement() { return { getContext() { return null; } }; },
  } });
  try {
    const module = await import(`../src/webview/measureWidth.ts?noCanvas=${Date.now()}`) as typeof import('../src/webview/measureWidth');
    assert.deepEqual(module.measureColumnP95Width('abcd', []), { width: 106, hasContent: false });
    assert.equal(module.measureColumnP95Width('', ['0']).hasContent, true);
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});
