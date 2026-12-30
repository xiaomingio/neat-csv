/*
Purpose: Synthesize the VS Code extension (build/vscode/) and/or the Orca plugin (build/orca/) from root package.json + src/ manifests.
Usage: node scripts/build.mjs [--target=vscode|orca|all]
*/
import { build } from 'esbuild';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const PLUGIN_SCOPE = "[data-orca-plugin='neat-csv']";

function splitTopLevelSelectors(selectorText) {
  const parts = [];
  let current = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote = null;
  for (let i = 0; i < selectorText.length; i += 1) {
    const ch = selectorText[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < selectorText.length) {
        current += selectorText[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === '(') {
      parenDepth += 1;
      current += ch;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      current += ch;
    } else if (ch === '[') {
      bracketDepth += 1;
      current += ch;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
    } else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      const trimmed = current.trim();
      if (trimmed) parts.push(trimmed);
      current = '';
    } else {
      current += ch;
    }
  }
  const trimmed = current.trim();
  if (trimmed) parts.push(trimmed);
  return parts;
}

function scopeSingleSelector(raw, scope) {
  const sel = raw.trim();
  if (!sel) return sel;
  if (sel === ':root') return scope;
  if (sel.startsWith(':root[')) return `${scope}${sel.slice(':root'.length)}`;
  if (sel === 'html') return 'html';
  if (sel === 'body') return scope;
  if (sel.startsWith('body ')) return `${scope} ${sel.slice('body '.length)}`;
  if (sel.startsWith('body.') || sel.startsWith('body[')) return `${scope}${sel.slice('body'.length)}`;
  if (sel.startsWith('html ')) return `${scope} ${sel.slice('html '.length)}`;
  if (sel === '*') return `${scope} *, ${scope} *::before, ${scope} *::after`;
  if (sel.startsWith(scope)) return sel;
  return `${scope} ${sel}`;
}

function findMatchingBrace(css, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < css.length; i += 1) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\' && i + 1 < css.length) {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? css.length : end + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function scopeCss(css, scope) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    if (/\s/.test(css[i])) {
      out += css[i];
      i += 1;
      continue;
    }
    if (css[i] === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) {
        out += css.slice(i);
        break;
      }
      out += css.slice(i, end + 2);
      i = end + 2;
      continue;
    }
    const open = css.indexOf('{', i);
    const semi = css.indexOf(';', i);
    if (semi !== -1 && (open === -1 || semi < open)) {
      out += css.slice(i, semi + 1);
      i = semi + 1;
      continue;
    }
    if (open === -1) {
      out += css.slice(i);
      break;
    }
    const prelude = css.slice(i, open).trim();
    const close = findMatchingBrace(css, open);
    if (close === -1) {
      out += css.slice(i);
      break;
    }
    const body = css.slice(open + 1, close);
    if (prelude.startsWith('@media') || prelude.startsWith('@supports') || prelude.startsWith('@container')) {
      out += `${prelude} {${scopeCss(body, scope)}}`;
    } else if (prelude.startsWith('@')) {
      out += `${prelude} {${body}}`;
    } else {
      const scoped = splitTopLevelSelectors(prelude)
        .map(s => scopeSingleSelector(s, scope))
        .join(', ');
      out += `${scoped} {${body}}`;
    }
    i = close + 1;
  }
  return out;
}

const targetArg = process.argv.find(arg => arg.startsWith('--target='));
const target = targetArg ? targetArg.slice('--target='.length) : 'all';

if (!['all', 'vscode', 'orca'].includes(target)) {
  console.error(`Unknown build target: ${target}. Expected vscode, orca, or all.`);
  process.exit(1);
}

const [rootPkgRaw, baseCss, sharedUiCss] = await Promise.all([
  readFile('package.json', 'utf8'),
  readFile('src/webview/style.css', 'utf8'),
  readFile('src/webview/shared-ui.css', 'utf8'),
]);
const rootPkg = JSON.parse(rootPkgRaw);
const combinedCss = `${baseCss}\n\n${sharedUiCss}`;

const tasks = [];

if (target === 'all' || target === 'vscode') {
  tasks.push(
    (async () => {
      const vscodeManifest = JSON.parse(await readFile('src/vscode/manifest.json', 'utf8'));
      const synthesizedPkg = {
        name: rootPkg.name,
        displayName: vscodeManifest.displayName,
        description: rootPkg.description,
        version: rootPkg.version,
        publisher: vscodeManifest.publisher,
        license: rootPkg.license,
        homepage: rootPkg.homepage,
        repository: rootPkg.repository,
        bugs: rootPkg.bugs,
        ...Object.fromEntries(
          Object.entries(vscodeManifest).filter(([key]) => key !== 'displayName' && key !== 'publisher'),
        ),
      };
      await rm('build/vscode', { recursive: true, force: true });
      await mkdir('build/vscode/dist', { recursive: true });
      await mkdir('build/vscode/assets', { recursive: true });
      await Promise.all([
        writeFile('build/vscode/package.json', `${JSON.stringify(synthesizedPkg, null, 2)}\n`, 'utf8'),
        copyFile('src/vscode/.vscodeignore', 'build/vscode/.vscodeignore'),
        copyFile('assets/icon.png', 'build/vscode/assets/icon.png'),
        copyFile('MARKETPLACE.md', 'build/vscode/MARKETPLACE.md'),
        copyFile('LICENSE', 'build/vscode/LICENSE'),
        copyFile('CHANGELOG.md', 'build/vscode/CHANGELOG.md'),
        build({ entryPoints: ['src/extension.ts'], bundle: true, platform: 'node', target: 'node20', format: 'cjs', external: ['vscode'], outfile: 'build/vscode/dist/extension.js' }),
        build({ entryPoints: ['src/engine/worker.ts'], bundle: true, platform: 'node', target: 'node20', format: 'cjs', outfile: 'build/vscode/dist/worker.js' }),
        build({ entryPoints: ['src/webview/grid.ts'], bundle: true, platform: 'browser', target: 'es2022', outfile: 'build/vscode/dist/grid.js' }),
        writeFile('build/vscode/dist/style.css', combinedCss, 'utf8'),
        build({ entryPoints: ['tests/smokeTest.ts'], bundle: true, platform: 'node', target: 'node20', format: 'cjs', external: ['vscode'], outfile: 'build/vscode/dist/smokeTest.js' }),
      ]);
      console.log('Built VS Code target into build/vscode/');
    })(),
  );
}

if (target === 'all' || target === 'orca') {
  tasks.push(
    (async () => {
      const [orcaManifestRaw, orcaCss] = await Promise.all([
        readFile('src/orca/manifest.json', 'utf8'),
        readFile('src/orca/orca.css', 'utf8'),
      ]);
      const orcaManifest = JSON.parse(orcaManifestRaw);
      const repoUrl = typeof rootPkg.repository === 'string'
        ? rootPkg.repository
        : rootPkg.repository?.url;
      const synthesizedManifest = {
        manifestVersion: orcaManifest.manifestVersion,
        id: orcaManifest.id,
        name: orcaManifest.name,
        version: rootPkg.version,
        description: rootPkg.description,
        ...(orcaManifest.author !== undefined ? { author: orcaManifest.author } : {}),
        license: rootPkg.license,
        ...(repoUrl ? { repository: repoUrl } : {}),
        ...Object.fromEntries(
          Object.entries(orcaManifest).filter(
            ([key]) => !['manifestVersion', 'id', 'name', 'author'].includes(key),
          ),
        ),
      };
      const scopedCss = scopeCss(combinedCss, PLUGIN_SCOPE);
      await rm('build/orca', { recursive: true, force: true });
      await mkdir('build/orca/dist', { recursive: true });
      await mkdir('build/orca/assets', { recursive: true });
      await Promise.all([
        writeFile('build/orca/orca-plugin.json', `${JSON.stringify(synthesizedManifest, null, 2)}\n`, 'utf8'),
        copyFile('assets/icon.png', 'build/orca/assets/icon.png'),
        build({ entryPoints: ['src/orca/main.ts'], bundle: true, platform: 'browser', target: 'es2022', format: 'iife', outfile: 'build/orca/dist/grid.js' }),
        writeFile('build/orca/dist/style.css', `${scopedCss}\n\n${orcaCss}`, 'utf8'),
        copyFile('src/orca/index.html', 'build/orca/dist/index.html'),
      ]);
      console.log('Built Orca target into build/orca/');
    })(),
  );
}

await Promise.all(tasks);
