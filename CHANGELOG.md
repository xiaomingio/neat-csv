# Changelog

## 0.2.1

- Include plugin icon (`assets/icon.png`) in Orca plugin manifest and release bundle.
- Add unified `deploy`, `deploy:vscode`, and `deploy:orca` release scripts.

## 0.2.0

- Add dual-host Orca plugin support (`build/orca/`) alongside VS Code (`build/vscode/`), with persistent preferences via `orca.storage` (`storage:own`).
- Redesign table headers with automatic initial column fitting, pure CSS priority truncation, inline sort button (with multi-column Shift+Click sort), unified `⋮` column/row menus, `#` quick actions menu, and full-viewport drag previews.
- Add floating non-modal find/replace bar with whole-word matching, inline `<mark>` text highlighting, active-match pulse, full-cell edit modal (`F2` and top-right inline expand icon), DOM-accurate emoji/CJK text-mode alignment, and three row-density modes.
- Unify Lucide line icons, `neat-` CSS prefixing, strict TypeScript `TranslationKey` Simplified Chinese translations, and automated coverage/i18n/CSS guardrails.
- Preserve file mode permissions when atomically saving edited CSV files.

## 0.1.1

- Add the Neat CSV logo to the extension listing and project guides.

## 0.1.0

Initial release preparation.

- Spreadsheet-style CSV and TSV editing with progressive row loading.
- Filters, numeric/text sorting, pinned rows and columns, and selection statistics.
- Inline editing, copy with or without headers, batch operations, Undo and Redo.
- Aligned CSV Text mode and block editing.
- Save, Save As, view export, and recovery backups.
- Light/dark themes, English/Simplified Chinese, and guided help.
