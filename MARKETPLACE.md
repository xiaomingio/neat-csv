<img src="assets/icon.png" width="96" height="96" alt="Neat CSV logo">

# Neat CSV - Spreadsheet Editor

English | [简体中文](MARKETPLACE.zh-CN.md)

Open large CSV/TSV files quickly in **VS Code** and **Orca**. Select, edit, filter, and sort in a familiar table with auto-fitted columns on open, or switch to text mode with column colors, alignment, and block editing.

## Work in table mode

Copy, paste, fill, and find/replace (drag to select cells, then right-click or use the toolbar).

![Selected cells and context-menu actions](assets/screenshots/copy-options.png)

Edit inline (**Enter** or start typing; **Tab/Shift+Tab** moves across columns, **Alt+Enter** inserts a line break, **Escape** cancels) or press **F2** (or click **Expand** in the status bar) to open the large multiline editor modal with character/line counts and one-click Copy.

![Editing multiline text in a cell](assets/screenshots/edit-multiline.png)

Switch row density anytime from the toolbar between **Comfort**, **Compact**, and **Ultra**. Active selections highlight their matching row numbers and column headers together.

## Find and replace

Open the floating non-modal Find & Replace bar (**Find** button, **Cmd+F / Ctrl+F**, or **Cmd+H / Ctrl+H** for Replace) without blocking grid interaction. Toggle **Match case (`Aa`)**, **Match whole word (`ab`)**, and **Regular expression (`.*`)**. Matching text inside cells is highlighted with inline `<mark>` tags and a brief pulse when navigating between hits.

## Work in text mode

Switch modes (top-right **T** opens Text; the table icon returns). Read color-coded columns with optional alignment (**View → Align** or the top-right alignment icon). Fold multiline values onto one line (**View → Fold multiline** or the top-right fold icon; turn off to edit line breaks).

Block editing changes multiple lines together (hold **Option** on Mac or **Alt** on Windows/Linux and drag across lines, then type or delete; **Escape** returns to one cursor).

![A block selected across multiple lines](assets/screenshots/text-block-edit.png)

## Select the data you need

Select continuous or disconnected rows, columns, and cells (**Shift-click** extends a range; **Cmd-click** on Mac or **Ctrl-click** on Windows/Linux toggles disconnected selections; **Cmd+A / Ctrl+A** selects all cells).

Select rows (click or drag centered row numbers, using the modifiers above).

![Multiple selected rows](assets/screenshots/select-rows.png)

Select columns (click headers to select entire columns; use the **#** corner menu for quick table actions such as Select all, Auto-fit all columns, Unpin all, and Show all hidden columns).

![Multiple selected columns](assets/screenshots/select-columns.png)

Select disconnected cells (Cmd/Ctrl-click).

![Disconnected selected cells](assets/screenshots/select-cells.png)

## Filter and sort

Combine filters across columns: text, numbers, value lists, and regex (click a header's funnel, set conditions, then **Apply**).

![Filters across multiple columns](assets/screenshots/filters.png)

Headers stay clean with pure CSS prioritizing column names so icons gracefully step back in narrow columns. Use the lightweight sort button after each column name (**Click** cycles ascending, descending, and original order; **Shift+Click** builds multi-column sorts with numbered badges), or open the **⋮** column menu for sort direction, Auto/Number/Text type, filters, and column actions.

![Column sorting options](assets/screenshots/sorting.png)

## Work with columns and rows

Columns auto-fit on open so names, sort/filter icons, and **⋮** remain readable right away. Keep rows and columns visible while scrolling using the **⋮** menu on any column header or hovered row number (**Pin to left** / **Pin row to top**).

Every column action lives in the **⋮** menu—no double-click or right-click required: sort, filter, pin, auto-fit, hide, select entire column, **Move column left/right**, inline **Rename column**, insert left/right, and delete. Hovering any centered row number reveals its **⋮** row menu (pin, move up/down, insert above/below, duplicate, clear, auto-fit height, delete).

![Pinned rows and columns](assets/screenshots/pin-rows-columns.png)

Reorder columns directly by dragging a column header (**≥5px**) and releasing at the insertion line.

![Moving a column with a floating preview](assets/screenshots/reorder-columns-native.png)

## Selection statistics

See sum, average, minimum, maximum, and counts (select cells and check the bottom bar, or click **Calculate**). Quick **Edit** and **Expand** buttons sit right alongside the stats.

![Selection statistics below the table](assets/screenshots/selection-statistics.png)

## Check and clean data

Find empty cells, duplicates, and inconsistent column counts (**Data → Check data**, choose a type, then **Run check**). Fill matching cells together (check results or **Select listed results**, then right-click the selection → **Fill selection**).

![Empty cells selected from data-check results, with Fill selection in the context menu](assets/screenshots/data-check-empty-cells.png)

## Open large files fast

Open large files quickly. Progressive loading shows browsable data without waiting for the entire file to load.

![Browsing a large CSV file](assets/screenshots/large-file.png)

## Save, export, and recover

Edited and inserted cells appear in pale red. Undo/Redo covers cell edits and row/column changes (**Edit → Undo / Redo**, toolbar arrows, or **Cmd+Z / Cmd+Shift+Z** on Mac and **Ctrl+Z / Ctrl+Shift+Z** on Windows/Linux).

**Save** writes edits and manual row/column order (**File → Save** or **Cmd+S / Ctrl+S**). **Save As** creates a copy (**File → Save As**). **Export current view** exports filtered, sorted rows and visible columns (**File → Export current view**, then choose a destination). Pinning affects only the view.

Backups before overwrite keep up to **5 recent versions per file** within the storage budget. Restore older versions, including backups of moved files (**File → Recover** to browse, restore, or clean up; **Settings → Backup settings** for preferences).

## Tips while you work

Hover over cells, headers, or buttons for blue Tips explaining click, drag, and shortcut actions. The tour also introduces Tips (top-right **?** or **View → Quick guide** replays it).

![Blue Tips beside the menus explain how to select and edit cells](assets/screenshots/operation-tips.png)

## Dark mode

Switch between light and dark themes (far-right theme icon or **View → Switch color theme**). Your choice is remembered.

![Dark table view with selected cells and statistics](assets/screenshots/dark-mode.png)

## Also included

- Row heights and column widths (drag dividers to resize; double-click to fit; or use **Auto-fit** from **#** / **⋮** menus).
- Column management and row navigation (**Columns** toolbar button to show, hide, or locate columns; **View → Go to row**).
- Links, including URLs within text (click to open in your browser).
- Headerless files, encodings, and custom delimiters (**View → First row as headers**; **Data → File format**).
- English/Simplified Chinese interface (**Settings → Language**).

## Getting started

- **VS Code**: Install and open a CSV or TSV. If needed, choose **Neat CSV** from **Reopen Editor With**. Requires desktop VS Code 1.95+.
- **Orca**: Requires Orca `>=1.4.248`. Build with `npm run build:orca` and load `build/orca/` as a plugin.
