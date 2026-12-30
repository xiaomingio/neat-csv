/*
Expanded multiline cell editor/viewer modal with character count, line count,
one-click Copy, and Cmd/Ctrl+Enter save.
*/
import { t } from '../Locale';
import { createIcon } from './Icons';

export type CellExpandOptions = {
  title: string;
  value: string;
  onSave: (value: string) => Promise<void>;
  onCopy: (text: string) => Promise<void>;
};

export class CellExpandModal {
  private readonly backdrop = document.createElement('div');
  private readonly dialog = document.createElement('div');
  private readonly titleEl = document.createElement('strong');
  private readonly textarea = document.createElement('textarea');
  private readonly metaEl = document.createElement('span');
  private readonly errorEl = document.createElement('div');
  private readonly copyBtn = document.createElement('button');
  private readonly saveBtn = document.createElement('button');
  private readonly cancelBtn = document.createElement('button');
  private current?: CellExpandOptions;
  private saving = false;
  private copyTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly root: HTMLElement, private readonly onClose: () => void) {
    this.backdrop.className = 'neat-cell-expand-backdrop';
    this.backdrop.hidden = true;
    this.dialog.className = 'neat-cell-expand-dialog';
    this.dialog.setAttribute('role', 'dialog');
    this.dialog.setAttribute('aria-modal', 'true');

    const header = document.createElement('header');
    header.className = 'neat-cell-expand-header';
    this.titleEl.className = 'neat-cell-expand-title';
    this.metaEl.className = 'neat-cell-expand-meta';
    this.copyBtn.type = 'button';
    this.copyBtn.className = 'neat-cell-expand-copy';
    this.setCopyState(false);
    this.copyBtn.addEventListener('click', () => void this.copy());
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'neat-cell-expand-close';
    closeBtn.append(createIcon('x'));
    closeBtn.setAttribute('aria-label', t('Close'));
    closeBtn.addEventListener('click', () => this.close());
    header.append(this.titleEl, this.metaEl, this.copyBtn, closeBtn);

    this.textarea.className = 'neat-cell-expand-textarea';
    this.textarea.spellcheck = false;
    this.textarea.addEventListener('input', () => this.updateMeta());

    this.errorEl.className = 'neat-cell-expand-error';
    this.errorEl.setAttribute('role', 'alert');
    this.errorEl.hidden = true;

    const footer = document.createElement('footer');
    footer.className = 'neat-cell-expand-footer';
    const hint = document.createElement('span');
    hint.className = 'neat-cell-expand-hint';
    const mod = /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl+';
    hint.textContent = `${mod}Enter: ${t('Save')} · Esc: ${t('Cancel')}`;

    this.cancelBtn.type = 'button';
    this.cancelBtn.textContent = t('Cancel');
    this.cancelBtn.addEventListener('click', () => this.close());

    this.saveBtn.type = 'button';
    this.saveBtn.className = 'primary';
    this.saveBtn.textContent = t('Save');
    this.saveBtn.addEventListener('click', () => void this.save());

    footer.append(hint, this.cancelBtn, this.saveBtn);
    this.dialog.append(header, this.textarea, this.errorEl, footer);
    this.backdrop.append(this.dialog);
    this.root.append(this.backdrop);

    this.backdrop.addEventListener('pointerdown', event => {
      if (event.target === this.backdrop) this.close();
    });
    this.dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.close();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        void this.save();
      }
    });
  }

  get open(): boolean {
    return !this.backdrop.hidden;
  }

  show(options: CellExpandOptions): void {
    this.current = options;
    this.saving = false;
    this.titleEl.textContent = options.title;
    this.textarea.value = options.value;
    this.textarea.readOnly = false;
    this.saveBtn.disabled = false;
    this.errorEl.hidden = true;
    this.errorEl.textContent = '';
    this.setCopyState(false);
    this.updateMeta();
    this.backdrop.hidden = false;
    this.textarea.focus({ preventScroll: true });
    this.textarea.setSelectionRange(this.textarea.value.length, this.textarea.value.length);
  }

  close(): void {
    if (this.saving || !this.open) return;
    clearTimeout(this.copyTimer);
    this.backdrop.hidden = true;
    this.current = undefined;
    this.onClose();
  }

  private updateMeta(): void {
    const val = this.textarea.value;
    const lines = val ? val.split(/\r\n|\r|\n/).length : 0;
    this.metaEl.textContent = t('{chars} chars · {lines} lines', { chars: val.length.toLocaleString(), lines: lines.toLocaleString() });
  }

  private setCopyState(copied: boolean): void {
    const label = document.createElement('span');
    label.textContent = t(copied ? 'Copied' : 'Copy');
    this.copyBtn.replaceChildren(createIcon(copied ? 'check' : 'copy'), label);
  }

  private async copy(): Promise<void> {
    if (!this.current) return;
    try {
      await this.current.onCopy(this.textarea.value);
      this.setCopyState(true);
      clearTimeout(this.copyTimer);
      this.copyTimer = setTimeout(() => this.setCopyState(false), 1500);
    } catch (err) {
      this.errorEl.textContent = err instanceof Error ? err.message : String(err);
      this.errorEl.hidden = false;
    }
  }

  private async save(): Promise<void> {
    if (!this.current || this.saving) return;
    this.saving = true;
    this.saveBtn.disabled = true;
    this.textarea.readOnly = true;
    this.errorEl.hidden = true;
    try {
      await this.current.onSave(this.textarea.value);
      this.saving = false;
      this.close();
    } catch (err) {
      this.saving = false;
      this.saveBtn.disabled = false;
      this.textarea.readOnly = false;
      this.errorEl.textContent = err instanceof Error ? err.message : String(err);
      this.errorEl.hidden = false;
      this.textarea.focus({ preventScroll: true });
    }
  }
}
