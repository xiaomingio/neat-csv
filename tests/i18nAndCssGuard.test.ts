/*
Purpose: Guard bilingual i18n completeness (key coverage and placeholder parity)
and enforce the `neat-` CSS class prefix convention with explicit allowlists.
*/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');

function loadTranslations(): Map<string, string> {
  const dict = new Map<string, string>();
  const entryRe = /(["'])((?:\\.|(?!\1)[^\\])*)\1\s*:\s*(["'])((?:\\.|(?!\3)[^\\])*)\3/g;
  for (const rel of ['src/CoreMessages.ts', 'src/webview/UiTranslations.ts']) {
    const text = readFileSync(join(ROOT, rel), 'utf8');
    let match: RegExpExecArray | null;
    while ((match = entryRe.exec(text))) {
      const key = match[2].replace(/\\(.)/g, '$1');
      const val = match[4].replace(/\\(.)/g, '$1');
      dict.set(key, val);
    }
  }
  return dict;
}

function extractPlaceholders(value: string): string[] {
  return [...new Set(value.match(/\{[a-zA-Z0-9_]+\}/g) ?? [])].sort();
}

test('all webview t() literal keys have non-empty Chinese translations with matching placeholders', () => {
  const dict = loadTranslations();
  assert.ok(dict.size > 0, 'translation catalog must not be empty');

  // Verify every entry inside CoreMessages.ts and UiTranslations.ts has non-empty value and matching placeholders
  const dictErrors: string[] = [];
  for (const [enKey, zhVal] of dict.entries()) {
    if (!zhVal.trim()) {
      dictErrors.push(`Empty translation for key: ${JSON.stringify(enKey)}`);
      continue;
    }
    const enPh = extractPlaceholders(enKey);
    const zhPh = extractPlaceholders(zhVal);
    if (enPh.join(',') !== zhPh.join(',')) {
      dictErrors.push(
        `Placeholder mismatch for ${JSON.stringify(enKey)}: en=[${enPh.join(',')}] zh=[${zhPh.join(',')}] (${JSON.stringify(zhVal)})`
      );
    }
  }
  assert.deepEqual(dictErrors, [], `Translation dictionary errors:\n${dictErrors.join('\n')}`);

  // Verify every literal t('...') call in src/webview/*.ts (and src/CsvDocument.ts) exists in catalog
  const callRe = /\bt\(\s*(["'])((?:\\.|(?!\1)[^\\])*)\1/g;
  const targets = [
    ...readdirSync(join(ROOT, 'src/webview'))
      .filter(name => name.endsWith('.ts') && name !== 'UiTranslations.ts')
      .map(name => `src/webview/${name}`),
    'src/CsvDocument.ts',
  ];

  const missing: string[] = [];
  for (const rel of targets) {
    const text = readFileSync(join(ROOT, rel), 'utf8');
    let match: RegExpExecArray | null;
    while ((match = callRe.exec(text))) {
      const key = match[2].replace(/\\(.)/g, '$1');
      const zh = dict.get(key);
      if (!zh || !zh.trim()) {
        missing.push(`${rel}: ${JSON.stringify(key)}`);
      }
    }
  }
  assert.deepEqual(missing, [], `Missing Chinese translations:\n${missing.join('\n')}`);
});

test('CSS and new webview UI files use the neat- class prefix outside explicit allowlists', () => {
  // Explicit allowlist of upstream base layout/state classes, CodeMirror (.cm-*), and host theme classes.
  const cssAllowlist = new Set([
    // Upstream base grid/toolbar classes from style.css
    'csv-editor',
    'viewport',
    'status',
    'grid-row',
    'cell',
    'row-number',
    'toolbar',
    'column-heading',
    'column-label',
    'column-filter-button',
    'corner',
    'text-code',
    // Upstream state/modifier classes
    'active',
    'dragging',
    'drop-after',
    'drop-before',
    'expanded',
    'filtered',
    'primary',
    // Host theme classes (Orca html.light / html.dark)
    'light',
    'dark',
  ]);

  const uiTsAllowlist = new Set([
    // Shared state/modifier classes
    'active',
    'expanded',
    'primary',
    // Existing inline editor classes shared with upstream InlineCellEditor.ts / style.css
    'inline-cell-editor',
    'inline-cell-error',
    'inline-cell-input',
  ]);

  const violations: string[] = [];

  for (const rel of ['src/webview/shared-ui.css', 'src/orca/orca.css']) {
    const raw = readFileSync(join(ROOT, rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const classRe = /\.([a-zA-Z_-][a-zA-Z0-9_-]*)/g;
    let match: RegExpExecArray | null;
    while ((match = classRe.exec(raw))) {
      const cls = match[1];
      if (cls.startsWith('neat-') || cls.startsWith('cm-') || cls.startsWith('vscode-')) continue;
      if (!cssAllowlist.has(cls)) {
        violations.push(`${rel}: .${cls}`);
      }
    }
  }

  for (const rel of [
    'src/webview/CellExpandModal.ts',
    'src/webview/OrcaSearchBar.ts',
    'src/webview/OrcaInlineCellEditor.ts',
    'src/webview/OrcaRowLayout.ts',
  ]) {
    const raw = readFileSync(join(ROOT, rel), 'utf8');
    const found = new Set<string>();
    for (const m of raw.matchAll(/className\s*=\s*["']([^"']+)["']/g)) {
      for (const cls of m[1].split(/\s+/)) if (cls) found.add(cls);
    }
    for (const m of raw.matchAll(/classList\.(?:add|toggle|remove|contains)\(([^)]+)\)/g)) {
      for (const sm of m[1].matchAll(/["']([a-zA-Z_-][a-zA-Z0-9_-]*)["']/g)) found.add(sm[1]);
    }
    for (const cls of found) {
      if (cls.startsWith('neat-') || cls.startsWith('cm-') || cls.startsWith('vscode-')) continue;
      if (!uiTsAllowlist.has(cls)) {
        violations.push(`${rel}: .${cls}`);
      }
    }
  }

  assert.deepEqual(
    [...new Set(violations)].sort(),
    [],
    `Found non-prefixed custom CSS classes:\n${[...new Set(violations)].sort().join('\n')}`
  );
});
