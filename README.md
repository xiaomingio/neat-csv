<img src="assets/icon.png" width="96" height="96" alt="Neat CSV logo">

# Neat CSV - Spreadsheet Editor

English | [简体中文](README.zh-CN.md)

Open large CSV and TSV files quickly in **VS Code** and **Orca**. Edit in a familiar spreadsheet, or switch to aligned, color-coded text with block editing.

## Features

- Progressive loading for large files with automatic column-width fitting on open.
- Dual-target support: **VS Code** (`build/vscode/`) and **Orca** (`build/orca/`).
- Streamlined headers that prioritize column names, click-to-select columns, drag (≥5px) to reorder, inline sort button (`Shift+click` for multi-column sorting), and full `⋮` menus (including inline rename and move left/right with zero double-click or right-click required).
- Centered row numbers with hover `⋮` row menus and a `#` quick-actions menu for the whole table.
- Floating Find & Replace bar (case sensitivity, whole word, regex, in-cell `<mark>` highlights, and pulse feedback), expanded cell editor (`F2`), three row densities (**Comfort / Compact / Ultra**), and linked selection highlighting.
- Cell editing, range and disconnected selections, clipboard actions, batch fill, column filters, pinned rows/columns, and resizing.
- Text mode with column alignment, multiline folding, and multiple cursors.
- Selection statistics, data checks, Undo/Redo, Save As, view export, and recovery versions.
- Light/dark themes, English/Simplified Chinese, and guided help.

See the [feature guide and screenshots](MARKETPLACE.md).

## Install and open

- **VS Code**: Requires desktop VS Code 1.95 or newer. Install [Neat CSV from the Marketplace](https://marketplace.visualstudio.com/items?itemName=xiaomingio.neat-csv), then open a CSV or TSV file. Use **Reopen Editor With → Neat CSV** if needed. You can also install a VSIX using **Extensions → Install from VSIX…**.
- **Orca**: Requires Orca `>=1.4.248`. Build the plugin with `npm run build:orca`, then load `build/orca/` as a plugin folder in Orca.

## Known Limitations (Orca)

As of **Orca 1.4.326 (Plugin API 1.10)**:

- **Large files**: Orca's `sandboxed-ui` custom editors receive the full document text over IPC without direct filesystem access or chunked streaming, so oversized CSV files are blocked by Orca's host size limit. Use the VS Code extension for multi-hundred-MB CSV files.
- **Local backup history**: Without filesystem storage access, local disk backup history is unavailable in Orca; Undo/Redo works in memory during the session.
- **View switcher**: Orca treats built-in text extensions (`.csv`, `.tsv`) as optional views, so switch from **Source** to **Neat CSV** in the tab bar when opening a file.

## Development

Requires Node.js 22 or newer and npm.

```sh
npm ci
npm run typecheck
npm test
npm run build          # builds both build/vscode/ and build/orca/
npm run build:vscode   # VS Code target only
npm run build:orca     # Orca target only
npx playwright install chromium --only-shell
npm run test:ui
npm run package
```

`src/extension.ts` and `src/vscode/` host the VS Code extension (`src/vscode/manifest.json`); `src/orca/` hosts the Orca plugin (`src/orca/manifest.json`); `src/engine/` handles file indexing, queries, edits, and saves; `src/webview/` implements the shared Table and Text modes. Cross-layer messages are in `src/protocol.ts`. Tests are in `tests/`.

The two examples are in `examples/`. Screenshots are in `assets/screenshots/`; `npm run screenshots` refreshes automated captures. Build outputs go to `build/vscode/dist/` and `build/orca/dist/`; VSIX packages go to `release/`.

## Marketplace description

`npm run package` uses `MARKETPLACE.md` as the extension's Marketplace overview. [简体中文介绍](MARKETPLACE.zh-CN.md) covers the same features.

## License

Licensed under the [GNU Affero General Public License v3.0 only](LICENSE) (`AGPL-3.0-only`).

The code license does not grant trademark rights to the Neat CSV name or logo. Use your own branding for a separately distributed product.
