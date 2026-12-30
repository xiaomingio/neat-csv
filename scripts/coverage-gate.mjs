import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_THRESHOLDS = Object.freeze({
  lines: 90,
  branches: 85,
});

const ANSI_ESCAPE_RE = /\x1b\[[0-9;]*m/g;
const LINE_PREFIX_RE = /^(?:[ℹ#]\s)?/;
const SEPARATOR_RE = /^-+$/;

function normalizePath(filePath) {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

function isExcludedPath(filePath) {
  const normalized = normalizePath(filePath);
  return (
    normalized === 'tests' ||
    normalized.startsWith('tests/') ||
    normalized.includes('/tests/') ||
    normalized === 'node_modules' ||
    normalized.startsWith('node_modules/') ||
    normalized.includes('/node_modules/')
  );
}

function parsePercent(raw) {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value) ? value : null;
}

function roundTwo(value) {
  return Math.round(value * 100) / 100;
}

function computeAverageMetrics(entries) {
  if (entries.length === 0) {
    return { lines: 0, branches: 0, funcs: 0, fileCount: 0 };
  }
  let lines = 0;
  let branches = 0;
  let funcs = 0;
  for (const entry of entries) {
    lines += entry.lines;
    branches += entry.branches;
    funcs += entry.funcs;
  }
  return {
    lines: roundTwo(lines / entries.length),
    branches: roundTwo(branches / entries.length),
    funcs: roundTwo(funcs / entries.length),
    fileCount: entries.length,
  };
}

/**
 * Parse the coverage summary table printed by `node --experimental-test-coverage`.
 * Extracts `all files` metrics and individual file entries, excluding `tests/`
 * and `node_modules/` when computing core coverage metrics.
 */
export function parseCoverageSummary(output) {
  if (typeof output !== 'string' || !output.trim()) {
    throw new Error('Coverage output is empty; cannot parse coverage summary.');
  }

  const lines = output.replace(ANSI_ESCAPE_RE, '').split(/\r?\n/);
  const dirStack = [];
  const files = [];
  const excludedFiles = [];
  let allFiles = null;
  let inTable = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(LINE_PREFIX_RE, '');
    if (!line.trim()) {
      continue;
    }

    if (!line.includes('|')) {
      if (SEPARATOR_RE.test(line.trim())) {
        inTable = true;
      }
      continue;
    }

    const parts = line.split('|');
    if (parts.length < 4) {
      continue;
    }

    const rawName = parts[0];
    const name = rawName.trim();
    if (!name || name.toLowerCase() === 'file') {
      inTable = true;
      continue;
    }

    if (!inTable) {
      continue;
    }

    const linePct = parsePercent(parts[1]);
    const branchPct = parsePercent(parts[2]);
    const funcPct = parsePercent(parts[3]);
    const uncoveredLines = (parts[4] ?? '').trim();

    if (name.toLowerCase() === 'all files') {
      if (linePct === null || branchPct === null || funcPct === null) {
        throw new Error('Coverage summary "all files" row contains invalid percentages.');
      }
      allFiles = { lines: linePct, branches: branchPct, funcs: funcPct };
      continue;
    }

    const indent = rawName.length - rawName.trimStart().length;

    // Directory header row (empty metric columns)
    if (linePct === null && branchPct === null && funcPct === null) {
      dirStack.length = indent;
      dirStack[indent] = name;
      continue;
    }

    if (linePct === null || branchPct === null || funcPct === null) {
      continue;
    }

    let filePath;
    if (name.includes('/') || name.includes('\\')) {
      filePath = normalizePath(name);
    } else {
      const prefix = dirStack.slice(0, indent).filter(Boolean);
      filePath = normalizePath([...prefix, name].join('/'));
    }

    const entry = {
      path: filePath,
      lines: linePct,
      branches: branchPct,
      funcs: funcPct,
      uncoveredLines,
    };

    if (isExcludedPath(filePath)) {
      excludedFiles.push(entry);
    } else {
      files.push(entry);
    }
  }

  if (!allFiles) {
    throw new Error('Coverage summary is missing the "all files" row.');
  }

  // Use Node's exact weighted totals when nothing was excluded; otherwise
  // recompute core metrics across the remaining non-excluded files.
  const core =
    excludedFiles.length === 0
      ? { ...allFiles, fileCount: files.length }
      : computeAverageMetrics(files);

  return {
    allFiles,
    core,
    files,
    excludedFiles,
  };
}

/**
 * Evaluate parsed coverage summary metrics against threshold requirements.
 * Returns `{ passed, failures, summary }`.
 */
export function evaluateCoverageGate(summary, thresholds = DEFAULT_THRESHOLDS) {
  if (!summary || typeof summary !== 'object') {
    throw new Error('Coverage summary object is required.');
  }

  const metrics = summary.core ?? summary.allFiles;
  if (!metrics || typeof metrics !== 'object') {
    throw new Error('Coverage summary is missing metrics ("core" or "allFiles").');
  }

  const failures = [];
  for (const key of ['lines', 'branches', 'funcs']) {
    const required = thresholds[key];
    if (typeof required !== 'number' || !Number.isFinite(required)) {
      continue;
    }
    const actual = metrics[key];
    if (typeof actual !== 'number' || !Number.isFinite(actual)) {
      failures.push(`${key} coverage is missing (required >= ${required}%)`);
    } else if (actual < required) {
      failures.push(
        `${key} coverage ${actual.toFixed(2)}% is below threshold ${required.toFixed(2)}%`
      );
    }
  }

  return {
    passed: failures.length === 0,
    failures,
    summary,
  };
}

function runCli() {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const projectRoot = resolve(scriptDir, '..');
  const testsDir = join(projectRoot, 'tests');
  const testFiles = readdirSync(testsDir)
    .filter((name) => name.endsWith('.test.ts'))
    .sort()
    .map((name) => join('tests', name));

  const result = spawnSync(
    process.execPath,
    ['--experimental-test-coverage', '--import', 'tsx', '--test', ...testFiles],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
    }
  );

  if (result.stdout) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr) {
    process.stderr.write(result.stderr);
  }

  if (result.error) {
    process.stderr.write(`Coverage gate failed to execute tests: ${result.error.message}\n`);
    process.exit(1);
  }

  if (result.status !== 0) {
    process.stderr.write(`Coverage gate aborted: test run exited with code ${result.status ?? 1}.\n`);
    process.exit(result.status ?? 1);
  }

  const combinedOutput = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  let summary;
  try {
    summary = parseCoverageSummary(combinedOutput);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Coverage gate failed: ${message}\n`);
    process.exit(1);
  }

  const evaluation = evaluateCoverageGate(summary, DEFAULT_THRESHOLDS);
  const { lines, branches, funcs, fileCount } = summary.core;
  const excludedNote =
    summary.excludedFiles.length > 0
      ? `, excluded ${summary.excludedFiles.length} test/vendor file(s)`
      : '';

  if (!evaluation.passed) {
    process.stderr.write(
      `Coverage gate FAILED (core files: ${fileCount}${excludedNote}; lines ${lines.toFixed(2)}%, branches ${branches.toFixed(2)}%, funcs ${funcs.toFixed(2)}%):\n`
    );
    for (const failure of evaluation.failures) {
      process.stderr.write(`  - ${failure}\n`);
    }
    process.exit(1);
  }

  process.stdout.write(
    `Coverage gate PASSED (core files: ${fileCount}${excludedNote}; lines ${lines.toFixed(2)}% >= ${DEFAULT_THRESHOLDS.lines}%, branches ${branches.toFixed(2)}% >= ${DEFAULT_THRESHOLDS.branches}%, funcs ${funcs.toFixed(2)}%).\n`
  );
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}
