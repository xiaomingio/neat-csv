/*
Build, validate, and publish the Orca plugin bundle to its dedicated distribution repository.
Usage: node scripts/publish-orca.mjs [--dry-run] [--repo <git-url>]
*/
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const repoFlagIndex = args.indexOf('--repo');
const repoName = pkg.name;
const version = pkg.version;
const tag = `v${version}`;
const orcaManifest = JSON.parse(readFileSync(join(ROOT, 'src/orca/manifest.json'), 'utf8'));
const publisher = orcaManifest.publisher || 'xiaomingio';
const releaseRepo =
  (repoFlagIndex >= 0 ? args[repoFlagIndex + 1] : undefined) ||
  process.env.ORCA_RELEASE_REPO ||
  `https://github.com/${publisher}/${repoName}-orca.git`;

function run(cmd, cmdArgs, cwd = ROOT) {
  execFileSync(cmd, cmdArgs, { cwd, stdio: 'inherit' });
}

function capture(cmd, cmdArgs, cwd = ROOT) {
  return execFileSync(cmd, cmdArgs, { cwd, encoding: 'utf8' }).trim();
}

console.log(`==> Building Orca target for ${repoName} ${tag}...`);
run('npm', ['run', 'build:orca']);

const orcaBuildDir = join(ROOT, 'build/orca');
run('orca', ['plugin', 'validate', orcaBuildDir]);
run('orca', ['plugin', 'check', orcaBuildDir]);

const staging = mkdtempSync(join(tmpdir(), `${repoName}-orca-release-`));
try {
  console.log(`==> Cloning ${releaseRepo} into ${staging}...`);
  try {
    run('git', ['clone', '--depth', '1', '--branch', 'main', releaseRepo, staging]);
  } catch {
    run('git', ['init', '-b', 'main'], staging);
    run('git', ['remote', 'add', 'origin', releaseRepo], staging);
  }

  for (const entry of readdirSync(staging)) {
    if (entry === '.git') continue;
    rmSync(join(staging, entry), { recursive: true, force: true });
  }

  cpSync(orcaBuildDir, staging, { recursive: true });
  cpSync(join(ROOT, 'LICENSE'), join(staging, 'LICENSE'));

  const readmeSource = existsSync(join(ROOT, 'MARKETPLACE.md'))
    ? join(ROOT, 'MARKETPLACE.md')
    : join(ROOT, 'README.md');
  const rawBase = `https://raw.githubusercontent.com/${publisher}/${repoName}/main/`;
  let readme = readFileSync(readmeSource, 'utf8');
  readme = readme.replace(/(\]\()(?:\.\/)?(assets\/[^)\s]+)\)/g, (_, p, rel) => `${p}${rawBase}${rel})`);
  readme = readme.replace(/(src=["'])(?:\.\/)?(assets\/[^"']+)(["'])/g, (_, p, rel, q) => `${p}${rawBase}${rel}${q}`);
  writeFileSync(join(staging, 'README.md'), readme, 'utf8');

  run('git', ['add', '-A'], staging);
  const status = capture('git', ['status', '--porcelain'], staging);
  if (status) {
    run('git', ['commit', '-m', `Release ${tag}`], staging);
  } else {
    console.log('==> No file changes compared to current main.');
  }

  run('orca', ['plugin', 'validate', '.'], staging);
  run('orca', ['plugin', 'release-entry', '.'], staging);

  if (dryRun) {
    console.log(`==> Dry run complete for ${publisher}.${repoName} ${tag} (${releaseRepo}).`);
    process.exit(0);
  }

  const remoteTag = capture('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], staging);
  if (remoteTag) {
    throw new Error(
      `Tag ${tag} already exists on ${releaseRepo}. Bump package.json version before publishing a new Orca release (Orca's community catalog rejects moved tags).`,
    );
  }

  run('git', ['tag', tag], staging);
  run('git', ['push', '-u', 'origin', 'main'], staging);
  run('git', ['push', 'origin', tag], staging);
  console.log(`==> Published ${publisher}.${repoName} ${tag} to ${releaseRepo}`);
  console.log(`==> Check status: https://onorca.dev/plugins/${publisher}/${repoName}-orca`);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
