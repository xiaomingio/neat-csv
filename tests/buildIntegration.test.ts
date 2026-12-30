import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFile, mkdtemp, readFile, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const execute = promisify(execFile);

test('real dual-target builds synthesize matching package metadata and all runtime entry points', async () => {
  const root = resolve(__dirname, '..');
  const directory = await mkdtemp(join(tmpdir(), 'csv-build-integration-'));
  try {
    // Build into an isolated workspace so npm test cannot replace a developer build.
    for (const name of ['src', 'scripts', 'assets', 'tests', 'node_modules']) await symlink(join(root, name), join(directory, name), 'dir');
    for (const name of ['package.json', 'MARKETPLACE.md', 'LICENSE', 'CHANGELOG.md']) await copyFile(join(root, name), join(directory, name));
    await execute('npm', ['run', 'build'], { cwd: directory, timeout: 60000 });
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    const vscode = JSON.parse(await readFile(join(directory, 'build/vscode/package.json'), 'utf8'));
    const orca = JSON.parse(await readFile(join(directory, 'build/orca/orca-plugin.json'), 'utf8'));
    for (const manifest of [vscode, orca]) {
      for (const key of ['version', 'license', 'description']) assert.equal(manifest[key], pkg[key], `${key} must come from root package.json`);
    }
    assert.equal(vscode.name, pkg.name);
    assert.equal(vscode.publisher, 'xiaomingio');
    assert.equal(vscode.license, 'AGPL-3.0-only');
    assert.equal(orca.id, pkg.name);
    assert.equal(orca.execution, 'sandboxed-ui');
    assert.deepEqual(orca.capabilities, [{ kind: 'storage:own' }]);
    assert.deepEqual(orca.contributes.customEditors[0].extensions, ['.csv', '.tsv']);
    const required = [
      'build/vscode/' + vscode.main,
      'build/vscode/dist/worker.js', 'build/vscode/dist/grid.js', 'build/vscode/dist/style.css',
      'build/vscode/' + vscode.icon, 'build/vscode/LICENSE', 'build/vscode/MARKETPLACE.md', 'build/vscode/CHANGELOG.md',
      'build/orca/' + orca.contributes.customEditors[0].entry, 'build/orca/dist/grid.js', 'build/orca/dist/style.css',
    ];
    for (const path of required) assert.ok((await stat(join(directory, path))).size > 0, `${path} must exist and be nonempty`);
    const html = await readFile(join(directory, 'build/orca/dist/index.html'), 'utf8');
    assert.match(html, /grid\.js/); assert.match(html, /style\.css/);
    assert.equal(await readFile(join(directory, 'build/vscode/LICENSE'), 'utf8'), await readFile(join(root, 'LICENSE'), 'utf8'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
