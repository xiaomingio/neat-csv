/*
Orca-specific inline cell editor with Excel-style keyboard flow:
- Tab / Shift+Tab: commit and move to next / previous column
- Enter / Shift+Enter: commit and move to next / previous row
- Alt+Enter: insert newline inside cell
- Escape: cancel edit
- F2: optional escalate to expanded modal editor
*/
import { locale, t, tDynamic } from '../Locale';
import { createIcon } from './Icons';

export type InlineMoveDirection = 'nextCol' | 'prevCol' | 'nextRow' | 'prevRow';

type Edit = {
  value: string;
  initialValue?: string;
  cursorAtEnd?: boolean;
  label: string;
  anchor: () => DOMRect | null;
  commit: (value: string) => Promise<void>;
  onNavigate?: (direction: InlineMoveDirection) => void;
  onExpand?: (draft: string) => void;
};

export class OrcaInlineCellEditor {
  readonly element = document.createElement('div');
  readonly input = document.createElement('textarea');
  private readonly expandButton = document.createElement('button');
  private readonly error = document.createElement('div');
  private edit?: Edit;
  private pending?: Promise<boolean>;
  private message = '';

  constructor(root: HTMLElement, private readonly closed: (restoreFocus: boolean) => void) {
    this.element.className = 'inline-cell-editor';
    this.element.hidden = true;
    this.element.setAttribute('role', 'group');
    this.input.className = 'inline-cell-input';
    this.input.spellcheck = false;
    this.expandButton.type = 'button';
    this.expandButton.className = 'neat-inline-expand-btn';
    this.expandButton.hidden = true;
    this.expandButton.append(createIcon('maximize'));
    this.expandButton.addEventListener('mousedown', event => { event.preventDefault(); });
    this.expandButton.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      this.triggerExpand();
    });
    this.error.className = 'inline-cell-error';
    this.error.setAttribute('role', 'alert');
    this.element.append(this.input, this.expandButton, this.error);
    root.append(this.element);

    this.input.addEventListener('input', () => this.position());
    this.input.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.cancel();
        return;
      }
      if (event.key === 'F2' && this.edit?.onExpand) {
        event.preventDefault();
        event.stopPropagation();
        this.triggerExpand();
        return;
      }
      if (event.key === 'Enter' && event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        const start = this.input.selectionStart ?? this.input.value.length;
        const end = this.input.selectionEnd ?? start;
        this.input.value = `${this.input.value.slice(0, start)}\n${this.input.value.slice(end)}`;
        this.input.selectionStart = this.input.selectionEnd = start + 1;
        this.position();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        const dir: InlineMoveDirection = event.shiftKey ? 'prevCol' : 'nextCol';
        const nav = this.edit?.onNavigate;
        void this.commit(true).then(ok => { if (ok) nav?.(dir); });
        return;
      }
      if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        const dir: InlineMoveDirection = event.shiftKey ? 'prevRow' : 'nextRow';
        const nav = this.edit?.onNavigate;
        void this.commit(true).then(ok => { if (ok) nav?.(dir); });
      }
    });

    document.addEventListener('pointerdown', event => {
      if (this.open && !this.element.contains(event.target as Node)) void this.commit(false);
    }, true);
    document.addEventListener('scroll', event => {
      if (this.open && !this.element.contains(event.target as Node)) void this.commit(false);
    }, true);
    window.addEventListener('resize', () => this.position());
    locale.subscribe(() => this.translate());
    this.translate();
  }

  get open(): boolean { return this.edit !== undefined; }

  show(edit: Edit): void {
    if (this.open) throw new Error('Finish editing the current cell first.');
    this.edit = edit;
    this.message = '';
    this.input.value = edit.initialValue ?? edit.value;
    const hasExpand = Boolean(edit.onExpand);
    this.expandButton.hidden = !hasExpand;
    this.element.classList.toggle('neat-has-expand', hasExpand);
    this.input.readOnly = false;
    this.element.hidden = false;
    this.translate();
    this.position();
    this.input.focus({ preventScroll: true });
    if (edit.cursorAtEnd) {
      const end = this.input.value.length;
      this.input.setSelectionRange(end, end);
    } else {
      this.input.select();
    }
  }

  commit(restoreFocus = false): Promise<boolean> {
    if (this.pending) return this.pending;
    const edit = this.edit;
    if (!edit) return Promise.resolve(true);
    this.input.readOnly = true;
    this.pending = (async () => {
      try {
        if (this.input.value !== edit.value) await edit.commit(this.input.value);
        this.finish(restoreFocus);
        return true;
      } catch (error) {
        this.message = error instanceof Error ? error.message : String(error);
        this.input.readOnly = false;
        this.translate();
        this.position();
        this.input.focus({ preventScroll: true });
        return false;
      }
    })().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  cancel(): void {
    if (!this.pending) this.finish(true);
  }

  private finish(restoreFocus: boolean): void {
    this.edit = undefined;
    this.element.hidden = true;
    this.closed(restoreFocus);
  }

  private triggerExpand(): void {
    const onExpand = this.edit?.onExpand;
    if (!onExpand || this.pending) return;
    const draft = this.input.value;
    this.finish(false);
    onExpand(draft);
  }

  private translate(): void {
    this.input.setAttribute('aria-label', t('Cell value'));
    this.element.setAttribute('aria-label', t('Edit {cell}', { cell: this.edit?.label ?? '' }));
    this.expandButton.title = t('Edit full cell… (F2)');
    this.expandButton.setAttribute('aria-label', t('Edit full cell… (F2)'));
    this.input.dataset.tooltip = t('Enter/Shift+Enter: row · Tab/Shift+Tab: col · Alt+Enter: newline · Esc: cancel');
    this.error.textContent = this.message ? tDynamic(this.message) : '';
    this.error.hidden = !this.message;
  }

  private position(): void {
    if (!this.edit || this.element.hidden) return;
    const anchor = this.edit.anchor();
    if (!anchor) return;
    const margin = 5;
    const toolbar = document.querySelector('.toolbar')?.getBoundingClientRect().bottom ?? margin;
    const bottom = document.querySelector('.status')?.getBoundingClientRect().top ?? innerHeight - margin;
    const minTop = Math.min(innerHeight - 36, Math.max(margin, toolbar));
    const maxBottom = Math.max(minTop + 30, bottom - margin);
    const context = document.createElement('canvas').getContext('2d');
    if (context) context.font = getComputedStyle(this.input).font;
    let textWidth = 0;
    for (const line of this.input.value.slice(0, 65536).split(/\r\n|\r|\n/)) {
      textWidth = Math.max(textWidth, context?.measureText(line.slice(0, 8192)).width ?? line.length * 8);
    }
    const maxWidth = Math.max(40, innerWidth - margin * 2);
    const extraWidth = this.edit?.onExpand ? 52 : 30;
    const width = Math.min(maxWidth, Math.max(Math.min(anchor.width, maxWidth), Math.min(textWidth + extraWidth, 720)));
    const left = Math.max(margin, Math.min(anchor.left, innerWidth - width - margin));
    this.element.style.width = `${width}px`;
    this.element.style.left = `${left}px`;
    this.input.style.height = '1px';
    const errorHeight = this.message ? this.error.scrollHeight + 8 : 0;
    const height = Math.min(Math.max(28, this.input.scrollHeight + 2), maxBottom - minTop - errorHeight);
    const top = Math.max(minTop, Math.min(anchor.top, maxBottom - height - errorHeight));
    this.element.style.top = `${top}px`;
    this.input.style.height = `${height}px`;
  }
}
