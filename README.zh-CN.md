<img src="assets/icon.png" width="96" height="96" alt="Neat CSV logo">

# Neat CSV - Spreadsheet Editor

[English](README.md) | 简体中文

在 **VS Code** 和 **Orca** 中快速打开大型 CSV、TSV。在熟悉的表格模式下编辑，也可切换到按列着色、对齐并支持块编辑的文本模式。

## 功能

- 渐进加载大型文件，打开时默认自动调整列宽，完整显示列名与排序/筛选/`⋮` 图标。
- 双端支持：**VS Code**（`build/vscode/`）与 **Orca**（`build/orca/`）。
- 精简表头（纯 CSS 优先保文字自动退让）：单击列头选整列、拖动（≥5px）调整列序、列名后轻量排序按钮（`Shift+点击` 多列排序），`⋮` 菜单覆盖原地行内重命名、左右移列等完整操作（零双击/零右键依赖）。
- 行号居中显示并支持 hover `⋮` 行菜单，左上角 `#` 提供全表快捷菜单。
- 浮动查找替换栏（支持区分大小写、全字匹配、正则、单元格内命中文字 `<mark>` 高亮与脉冲提示）、大窗编辑（`F2`）、三档行密度（**舒适 / 紧凑 / 超紧凑**）及选区联动高亮。
- 单元格编辑、连续和不连续多选、复制粘贴、批量填充、列筛选、固定行列与调整尺寸。
- 文本模式支持列对齐、多行折叠和多光标编辑。
- 选区统计、数据检查、撤销重做、另存为、导出视图和版本恢复。
- 明暗主题、中英文界面和操作向导。

查看[功能指南及截图](MARKETPLACE.zh-CN.md)。

## 安装与打开

- **VS Code**：需要桌面版 VS Code 1.95 或更新版本。从 [Marketplace 安装 Neat CSV](https://marketplace.visualstudio.com/items?itemName=xiaomingio.neat-csv)，然后打开 CSV 或 TSV。必要时使用 **Reopen Editor With → Neat CSV**。也可通过 **Extensions → Install from VSIX…** 安装 VSIX。
- **Orca**：需要 Orca `>=1.4.248`。运行 `npm run build:orca` 构建后，将 `build/orca/` 目录作为插件加载即可。

## 已知限制（Orca）

截至 **Orca 1.4.326（Plugin API 1.10）**：

- **超大文件**：Orca 的 `sandboxed-ui` 自定义编辑器拿不到本地磁盘路径与流式分块读写权限，宿主会通过 IPC 整份传输文本并限制单文件体积，超大 CSV 会被宿主拦截。几百 MB 级大文件请使用 VS Code 版。
- **本地磁盘备份历史**：受限于沙箱无磁盘写入权限，Orca 端不提供本地磁盘版本备份目录；会话内支持内存 Undo/Redo。
- **默认视图切换**：`.csv` / `.tsv` 属于 Orca 内置文本类型，需在标签页视图切换器中手动从 **Source** 切到 **Neat CSV**。

## 本地开发

需要 Node.js 22 或更新版本及 npm。

```sh
npm ci
npm run typecheck
npm test
npm run build          # 同时构建 build/vscode/ 与 build/orca/
npm run build:vscode   # 仅构建 VS Code
npm run build:orca     # 仅构建 Orca
npx playwright install chromium --only-shell
npm run test:ui
npm run package
```

`src/extension.ts` 与 `src/vscode/` 为 VS Code 扩展入口（`src/vscode/manifest.json`）；`src/orca/` 为 Orca 插件入口（`src/orca/manifest.json`）；`src/engine/` 处理文件索引、查询、编辑和保存；`src/webview/` 实现共用的表格和文本模式。跨层消息定义在 `src/protocol.ts`，测试位于 `tests/`。

两份示例位于 `examples/`。截图位于 `assets/screenshots/`，`npm run screenshots` 更新自动截图。构建产物输出到 `build/vscode/dist/` 与 `build/orca/dist/`，VSIX 输出到 `release/`。

## Marketplace 介绍

`npm run package` 使用 `MARKETPLACE.md` 作为插件市场介绍。[中文版介绍](MARKETPLACE.zh-CN.md)覆盖相同功能。

## 许可证

代码采用 [GNU Affero General Public License v3.0](LICENSE)（仅第 3 版，`AGPL-3.0-only`）。

代码许可不授予 Neat CSV 名称或 Logo 的商标权。另行发布自己的产品时，请使用自己的品牌。
