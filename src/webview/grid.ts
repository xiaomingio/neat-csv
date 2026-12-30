/*
Mount the shared CSV editing interface inside the VS Code webview.
*/
import './UiTranslations';
import { CsvGrid } from './CsvGrid';
import { createVsCodeGridHost } from '../vscode/vscodeGridHost';

new CsvGrid(document.getElementById('app')!, createVsCodeGridHost());
