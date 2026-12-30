<img src="assets/icon.png" width="96" height="96" alt="Neat CSV logo">

# Neat CSV - Spreadsheet Editor

[English](MARKETPLACE.md) | 简体中文

在 **VS Code** 和 **Orca** 中快速打开大型 CSV、TSV。在熟悉的表格模式下选择、编辑、筛选和排序（打开即自动调整列宽），也可切换到文本模式，按列着色、对齐并进行块编辑。

## 在表格模式下操作

复制、粘贴、填充和查找替换（拖选单元格，右击或通过工具栏打开菜单）。

![选中单元格并打开右键菜单](assets/screenshots/copy-options.png)

支持直接行内编辑（**Enter** 或直接输入进入编辑；**Tab/Shift+Tab** 切换列，**Alt+Enter** 换行，**Escape** 取消），也可按 **F2**（或点击状态栏 **Expand**）打开大窗编辑器，显示字符数与行数并支持一键复制。

![双击编辑单元格中的多行文字](assets/screenshots/edit-multiline.png)

工具栏支持随时切换三档行高密度：**舒适（Comfort）**、**紧凑（Compact）**、**超紧凑（Ultra）**。选中区域会同步联动高亮对应的行号与列头。

## 浮动查找替换

点击工具栏 **Find**（或 **Cmd+F / Ctrl+F**，替换用 **Cmd+H / Ctrl+H**）打开右上角非模态浮动查找替换栏，不阻塞表格操作。支持 **区分大小写（`Aa`）**、**全字匹配（`ab`）**、**正则表达式（`.*`）**；单元格内命中文字以 `<mark>` 高亮显示，跳转匹配时附带脉冲提示。

## 在文本模式下编辑

切换表格与文本模式（右上角 **T** 进入文本，表格图标返回）。文本按列着色，可选对齐（**View → Align** 或右上角对齐图标）。多行内容可折叠为一行（**View → Fold multiline** 或右上角折叠图标；关闭后编辑换行）。

块编辑可同时修改多行（Mac 按住 **Option**、Windows/Linux 按住 **Alt** 跨行拖选，即可同步输入、删除；**Escape** 返回单光标）。

![跨多行选择文字进行块编辑](assets/screenshots/text-block-edit.png)

## 选择需要的数据

行、列、单元格均支持连续和不连续多选（**Shift + 点击**扩展连续选区；Mac **Cmd + 点击**、Windows/Linux **Ctrl + 点击**添加或取消不连续选择；**Cmd+A / Ctrl+A** 全选单元格）。

选择多行（点击或拖动居中的行号，配合上述快捷键）。

![选中多行数据](assets/screenshots/select-rows.png)

选择多列（单击列头选中整列；左上角 **#** 全表快捷菜单支持全选单元格、自适应所有列宽、取消固定所有列/行、显示所有隐藏列）。

![选中多列数据](assets/screenshots/select-columns.png)

选择分散的单元格（Cmd/Ctrl + 点击）。

![选中不连续的单元格](assets/screenshots/select-cells.png)

## 筛选和排序

组合多列筛选，支持文字、数字、枚举值和正则表达式（点击表头漏斗，设置条件，点击 **Apply**）。

![组合多个列的筛选条件](assets/screenshots/filters.png)

表头精简为纯 CSS 布局，列宽较窄时优先保留文字、自动退让图标。列名后提供轻量排序按钮（**单击**循环切换升序、降序、原始顺序；**Shift+单击**组合多列排序并显示顺序角标），也可通过 **⋮** 列菜单选择排序方向、自动/数字/文本类型与更多列操作。

![列的排序选项](assets/screenshots/sorting.png)

## 行列操作

打开文件默认自动调整列宽，完整显示列名与排序/筛选/`⋮` 图标。可通过列头或行号 hover 出现的 **⋮** 菜单固定行列（**Pin to left** / **Pin row to top**），滚动时保持可见。

列菜单 **⋮** 涵盖完整操作，零双击/零右键依赖：排序、筛选、固定、自适应列宽、隐藏、选整列、**左右移列**、原地行内**重命名列**、左侧/右侧插入列与删除列。鼠标悬停在居中行号上即出现 **⋮** 行菜单，支持固定、上移/下移、上下插行、复制行、清空、自适应行高和删除。

![固定行列后滚动查看数据](assets/screenshots/pin-rows-columns.png)

按住列头拖动（**≥5px**）至插入线后释放即可直接调整列顺序。

![拖动列时的悬浮预览](assets/screenshots/reorder-columns-native.png)

## 选区统计

选区统计包括总和、平均值、最小值、最大值和数量（选中后在底部查看，或点击 **Calculate**），右侧附带快捷 **Edit** 与 **Expand** 按钮。

![表格底部的选区统计](assets/screenshots/selection-statistics.png)

## 检查和清理数据

检查空单元格、重复值和列数不一致的记录（**Data → Check data** 选择类型，点击 **Run check**）。批量填充问题单元格（勾选结果或 **Select listed results**，右击选区 → **Fill selection**）。

![选中检查结果中的空单元格，并打开包含填充操作的右键菜单](assets/screenshots/data-check-empty-cells.png)

## 极速打开大文件

大文件也能快速打开。渐进加载，尽早显示可浏览的数据，无需等待整个文件加载完成。

![浏览大型 CSV 文件](assets/screenshots/large-file.png)

## 保存、导出和恢复

修改和新增单元格以浅红色高亮。编辑及行列调整均可撤销、重做（**Edit → Undo / Redo** 或顶部箭头；Mac **Cmd+Z / Cmd+Shift+Z**，Windows/Linux **Ctrl+Z / Ctrl+Shift+Z**）。

**Save** 保存修改及手动调整的行列顺序（**File → Save**，或 **Cmd+S / Ctrl+S**）。**Save As** 另存副本（**File → Save As**）。**Export current view** 导出筛选、排序后的可见数据（**File → Export current view**，选择位置）。固定行列仅影响视图。

覆盖前自动备份，在存储限额内每个文件保留最近 **5 个版本**。可恢复旧版本，也可查找已移动文件的备份（**File → Recover** 浏览、恢复、清理；**Settings → Backup settings** 调整设置）。

## 随手查看 Tips

悬停单元格、表头或按钮，顶部蓝色 Tips 即显示单击、拖动和快捷键说明。向导也会介绍提示区（右上角 **?** 或 **View → Quick guide** 重看向导）。

![顶部菜单旁的蓝色 Tips 显示选择和编辑单元格的操作说明](assets/screenshots/operation-tips.png)

## 深色模式

随时切换明暗主题（点击最右侧主题图标或 **View → Switch color theme**），自动记住你的选择。

![深色表格中的选区和统计](assets/screenshots/dark-mode.png)

## 其他功能

- 调整行高、列宽（拖动分割线调整，双击适应内容；也可在 **#** / **⋮** 菜单一键自适应）。
- 列管理与跳转行（工具栏 **Columns** 按钮支持搜索、显隐和定位列；**View → Go to row** 跳转行）。
- 识别网址及文字中的链接（点击在浏览器打开）。
- 无表头文件、多种编码和分隔符（**View → First row as headers** 切换表头；**Data → File format** 设置格式）。
- 中英文界面（**Settings → Language** 切换）。

## 开始使用

- **VS Code**：安装后打开 CSV 或 TSV。若由其他编辑器打开，通过 **Reopen Editor With** 选择 **Neat CSV**。需要桌面版 VS Code 1.95+。
- **Orca**：需要 Orca `>=1.4.248`。运行 `npm run build:orca` 构建后加载 `build/orca/` 目录作为插件。
