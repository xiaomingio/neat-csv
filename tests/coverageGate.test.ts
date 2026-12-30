import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

interface CoverageMetrics {
  lines: number;
  branches: number;
  funcs: number;
}

interface CoreMetrics extends CoverageMetrics {
  fileCount: number;
}

interface CoverageFileEntry extends CoverageMetrics {
  path: string;
  uncoveredLines: string;
}

interface CoverageSummary {
  allFiles: CoverageMetrics;
  core: CoreMetrics;
  files: CoverageFileEntry[];
  excludedFiles: CoverageFileEntry[];
}

interface GateEvaluation {
  passed: boolean;
  failures: string[];
  summary: CoverageSummary;
}

interface CoverageGateModule {
  DEFAULT_THRESHOLDS: { lines: number; branches: number };
  parseCoverageSummary: (output: string) => CoverageSummary;
  evaluateCoverageGate: (
    summary: CoverageSummary,
    thresholds?: { lines?: number; branches?: number; funcs?: number }
  ) => GateEvaluation;
}

async function loadCoverageGate(): Promise<CoverageGateModule> {
  const scriptPath = resolve(__dirname, '../scripts/coverage-gate.mjs');
  return (await import(pathToFileURL(scriptPath).href)) as CoverageGateModule;
}

const SAMPLE_NODE_REPORT = `
ℹ tests 215
ℹ pass 215
ℹ fail 0
ℹ start of coverage report
ℹ --------------------------------------------------------------------------
ℹ file                 | line % | branch % | funcs % | uncovered lines
ℹ --------------------------------------------------------------------------
ℹ scripts              |        |          |         |
ℹ  build.mjs           |  90.40 |    76.84 |  100.00 | 21-22 78
ℹ src                  |        |          |         |
ℹ  CoreMessages.ts     | 100.00 |    88.89 |  100.00 |
ℹ  engine              |        |          |         |
ℹ   CsvFile.ts         |  97.61 |    92.11 |   93.90 | 123 128
ℹ --------------------------------------------------------------------------
ℹ all files            |  98.22 |    91.92 |   97.04 |
ℹ --------------------------------------------------------------------------
ℹ end of coverage report
`;

test('parseCoverageSummary extracts hierarchical files and exact all files totals', async () => {
  const { parseCoverageSummary } = await loadCoverageGate();
  const summary = parseCoverageSummary(SAMPLE_NODE_REPORT);

  assert.deepEqual(summary.allFiles, { lines: 98.22, branches: 91.92, funcs: 97.04 });
  assert.deepEqual(summary.core, { lines: 98.22, branches: 91.92, funcs: 97.04, fileCount: 3 });
  assert.equal(summary.excludedFiles.length, 0);
  assert.deepEqual(
    summary.files.map((entry) => entry.path),
    ['scripts/build.mjs', 'src/CoreMessages.ts', 'src/engine/CsvFile.ts']
  );
  assert.equal(summary.files[2].uncoveredLines, '123 128');
});

test('parseCoverageSummary excludes tests/ and node_modules/ when computing core coverage', async () => {
  const { parseCoverageSummary, evaluateCoverageGate } = await loadCoverageGate();
  const report = `
ℹ --------------------------------------------------------------------------
ℹ file                 | line % | branch % | funcs % | uncovered lines
ℹ --------------------------------------------------------------------------
ℹ src                  |        |          |         |
ℹ  alpha.ts            |  96.00 |    90.00 |  100.00 |
ℹ  beta.ts             |  92.00 |    84.00 |   80.00 | 12
ℹ tests                |        |          |         |
ℹ  alpha.test.ts       |  40.00 |    30.00 |   50.00 | 1-20
ℹ node_modules         |        |          |         |
ℹ  pkg                 |        |          |         |
ℹ   index.js           |  10.00 |    10.00 |   10.00 | 1-50
ℹ --------------------------------------------------------------------------
ℹ all files            |  65.00 |    55.00 |   60.00 |
ℹ --------------------------------------------------------------------------
`;

  const summary = parseCoverageSummary(report);
  assert.deepEqual(
    summary.files.map((entry) => entry.path),
    ['src/alpha.ts', 'src/beta.ts']
  );
  assert.deepEqual(
    summary.excludedFiles.map((entry) => entry.path),
    ['tests/alpha.test.ts', 'node_modules/pkg/index.js']
  );
  assert.deepEqual(summary.core, { lines: 94, branches: 87, funcs: 90, fileCount: 2 });

  const result = evaluateCoverageGate(summary, { lines: 90, branches: 85 });
  assert.equal(result.passed, true);
  assert.deepEqual(result.failures, []);
});

test('parseCoverageSummary handles flat paths and ANSI escape codes', async () => {
  const { parseCoverageSummary } = await loadCoverageGate();
  const report = [
    '\x1b[32m----------------------------------------------------------------\x1b[0m',
    'file                 | line % | branch % | funcs % | uncovered lines',
    '----------------------------------------------------------------',
    'src/main.ts          |  95.50 |    88.00 |   90.00 | 7',
    'tests/helper.ts      |  50.00 |    40.00 |   60.00 | 3-5',
    '----------------------------------------------------------------',
    'all files            |  80.00 |    70.00 |   75.00 |',
    '----------------------------------------------------------------',
  ].join('\n');

  const summary = parseCoverageSummary(report);
  assert.equal(summary.files.length, 1);
  assert.equal(summary.files[0].path, 'src/main.ts');
  assert.equal(summary.excludedFiles.length, 1);
  assert.equal(summary.excludedFiles[0].path, 'tests/helper.ts');
  assert.deepEqual(summary.core, { lines: 95.5, branches: 88, funcs: 90, fileCount: 1 });
});

test('parseCoverageSummary throws on empty output or missing all files summary', async () => {
  const { parseCoverageSummary } = await loadCoverageGate();

  assert.throws(() => parseCoverageSummary(''), /empty/i);
  assert.throws(
    () =>
      parseCoverageSummary(`
ℹ ----------------------------------------------------------------
ℹ file                 | line % | branch % | funcs % | uncovered lines
ℹ ----------------------------------------------------------------
ℹ src                  |        |          |         |
ℹ  only.ts             | 100.00 |   100.00 |  100.00 |
ℹ ----------------------------------------------------------------
`),
    /all files/i
  );
});

test('evaluateCoverageGate enforces exact threshold boundaries and reports failures', async () => {
  const { parseCoverageSummary, evaluateCoverageGate, DEFAULT_THRESHOLDS } = await loadCoverageGate();
  assert.deepEqual(DEFAULT_THRESHOLDS, { lines: 90, branches: 85 });

  const exact = parseCoverageSummary(`
ℹ ----------------------------------------------------------------
ℹ file                 | line % | branch % | funcs % | uncovered lines
ℹ ----------------------------------------------------------------
ℹ src/a.ts             |  90.00 |    85.00 |   95.00 |
ℹ ----------------------------------------------------------------
ℹ all files            |  90.00 |    85.00 |   95.00 |
ℹ ----------------------------------------------------------------
`);
  const exactResult = evaluateCoverageGate(exact, { lines: 90, branches: 85 });
  assert.equal(exactResult.passed, true);
  assert.deepEqual(exactResult.failures, []);

  const failing = parseCoverageSummary(`
ℹ ----------------------------------------------------------------
ℹ file                 | line % | branch % | funcs % | uncovered lines
ℹ ----------------------------------------------------------------
ℹ src/a.ts             |  89.99 |    84.99 |   79.50 | 10
ℹ ----------------------------------------------------------------
ℹ all files            |  89.99 |    84.99 |   79.50 |
ℹ ----------------------------------------------------------------
`);
  const failingResult = evaluateCoverageGate(failing, { lines: 90, branches: 85, funcs: 80 });
  assert.equal(failingResult.passed, false);
  assert.equal(failingResult.failures.length, 3);
  assert.match(failingResult.failures[0], /lines coverage 89\.99% is below threshold 90\.00%/);
  assert.match(failingResult.failures[1], /branches coverage 84\.99% is below threshold 85\.00%/);
  assert.match(failingResult.failures[2], /funcs coverage 79\.50% is below threshold 80\.00%/);
});
