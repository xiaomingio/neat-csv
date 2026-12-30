/*
Non-modal top-right floating Find & Replace widget for Orca Neat CSV.
Inspired by VS Code's find bar and neat-sqlite's SearchPanel without blocking grid interaction.
*/
import { t } from '../Locale';
import { createIcon } from './Icons';
import type { SearchOptions, SearchResult } from '../protocol';

export type SearchHighlight = {
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
};

export type OrcaSearchCallbacks = {
  search: (options: SearchOptions) => Promise<SearchResult>;
  locate: (row: number, col: number, pulse?: boolean) => Promise<void>;
  replaceOne: (match: { row: number; col: number }, options: SearchOptions, replacement: string) => Promise<void>;
  replaceAll: (options: SearchOptions, replacement: string) => Promise<void>;
  onClose: () => void;
  onHighlightChange?: () => void;
};

export class OrcaSearchBar {
  readonly element = document.createElement('div');
  private readonly toggleReplaceBtn = document.createElement('button');
  private readonly findInput = document.createElement('input');
  private readonly caseBtn = document.createElement('button');
  private readonly wholeWordBtn = document.createElement('button');
  private readonly regexBtn = document.createElement('button');
  private readonly countEl = document.createElement('span');
  private readonly prevBtn = document.createElement('button');
  private readonly nextBtn = document.createElement('button');
  private readonly closeBtn = document.createElement('button');
  private readonly replaceRow = document.createElement('div');
  private readonly replaceInput = document.createElement('input');
  private readonly replaceOneBtn = document.createElement('button');
  private readonly replaceAllBtn = document.createElement('button');
  private readonly errorEl = document.createElement('div');

  private replaceExpanded = false;
  private caseSensitive = false;
  private wholeWord = false;
  private regex = false;
  private matches: SearchResult['matches'] = [];
  private total = 0;
  private truncated = false;
  private activeIndex = -1;
  private searchTimer?: ReturnType<typeof setTimeout>;
  private searchSeq = 0;
  private busy = false;

  constructor(root: HTMLElement, private readonly callbacks: OrcaSearchCallbacks) {
    this.element.className = 'neat-search-bar';
    this.element.hidden = true;
    this.element.setAttribute('role', 'region');
    this.element.setAttribute('aria-label', t('Find and replace'));

    this.toggleReplaceBtn.type = 'button';
    this.toggleReplaceBtn.className = 'neat-search-toggle-replace';
    this.toggleReplaceBtn.append(createIcon('chevronRight'));
    this.toggleReplaceBtn.title = t('Toggle Replace');
    this.toggleReplaceBtn.setAttribute('aria-expanded', 'false');
    this.toggleReplaceBtn.addEventListener('click', () => this.setReplaceExpanded(!this.replaceExpanded));

    this.findInput.type = 'search';
    this.findInput.className = 'neat-search-input';
    this.findInput.placeholder = t('Find');
    this.findInput.setAttribute('aria-label', t('Find'));
    this.findInput.spellcheck = false;

    this.caseBtn.type = 'button';
    this.caseBtn.className = 'neat-search-flag';
    this.caseBtn.textContent = 'Aa';
    this.caseBtn.title = t('Match case');
    this.caseBtn.setAttribute('aria-pressed', 'false');
    this.caseBtn.addEventListener('click', () => {
      this.caseSensitive = !this.caseSensitive;
      this.caseBtn.classList.toggle('active', this.caseSensitive);
      this.caseBtn.setAttribute('aria-pressed', String(this.caseSensitive));
      this.callbacks.onHighlightChange?.();
      void this.runSearch(true);
    });

    this.wholeWordBtn.type = 'button';
    this.wholeWordBtn.className = 'neat-search-flag';
    this.wholeWordBtn.innerHTML = '<svg class="neat-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><text x="8" y="10.5" text-anchor="middle" fill="currentColor" stroke="none" font-size="9.5" font-weight="500" font-family="inherit">ab</text><path d="M2.5 13v1.2h11V13" stroke-width="1.2" stroke-linecap="square"/></svg>';
    this.wholeWordBtn.title = t('Match whole word');
    this.wholeWordBtn.setAttribute('aria-pressed', 'false');
    this.wholeWordBtn.addEventListener('click', () => {
      this.wholeWord = !this.wholeWord;
      this.wholeWordBtn.classList.toggle('active', this.wholeWord);
      this.wholeWordBtn.setAttribute('aria-pressed', String(this.wholeWord));
      this.callbacks.onHighlightChange?.();
      void this.runSearch(true);
    });

    this.regexBtn.type = 'button';
    this.regexBtn.className = 'neat-search-flag';
    this.regexBtn.textContent = '.*';
    this.regexBtn.title = t('Regular expression');
    this.regexBtn.setAttribute('aria-pressed', 'false');
    this.regexBtn.addEventListener('click', () => {
      this.regex = !this.regex;
      this.regexBtn.classList.toggle('active', this.regex);
      this.regexBtn.setAttribute('aria-pressed', String(this.regex));
      this.callbacks.onHighlightChange?.();
      void this.runSearch(true);
    });

    const findBox = document.createElement('div');
    findBox.className = 'neat-search-box';
    findBox.append(this.findInput, this.caseBtn, this.wholeWordBtn, this.regexBtn);

    this.countEl.className = 'neat-search-count';
    this.countEl.textContent = '';

    this.prevBtn.type = 'button';
    this.prevBtn.className = 'neat-search-nav';
    this.prevBtn.append(createIcon('arrowUp'));
    this.prevBtn.title = t('Previous match (Shift+Enter)');
    this.prevBtn.addEventListener('click', () => void this.step(-1));

    this.nextBtn.type = 'button';
    this.nextBtn.className = 'neat-search-nav';
    this.nextBtn.append(createIcon('arrowDown'));
    this.nextBtn.title = t('Next match (Enter)');
    this.nextBtn.addEventListener('click', () => void this.step(1));

    this.closeBtn.type = 'button';
    this.closeBtn.className = 'neat-search-close';
    this.closeBtn.append(createIcon('x'));
    this.closeBtn.title = t('Close (Esc)');
    this.closeBtn.addEventListener('click', () => this.close());

    const findRow = document.createElement('div');
    findRow.className = 'neat-search-row';
    findRow.append(this.toggleReplaceBtn, findBox, this.countEl, this.prevBtn, this.nextBtn, this.closeBtn);

    this.replaceRow.className = 'neat-search-row neat-replace-row';
    this.replaceRow.hidden = true;

    const spacer = document.createElement('span');
    spacer.className = 'neat-search-spacer';

    this.replaceInput.type = 'text';
    this.replaceInput.className = 'neat-search-input';
    this.replaceInput.placeholder = t('Replace');
    this.replaceInput.setAttribute('aria-label', t('Replace'));
    this.replaceInput.spellcheck = false;

    const replaceBox = document.createElement('div');
    replaceBox.className = 'neat-search-box';
    replaceBox.append(this.replaceInput);

    this.replaceOneBtn.type = 'button';
    this.replaceOneBtn.textContent = t('Replace');
    this.replaceOneBtn.addEventListener('click', () => void this.replaceCurrent());

    this.replaceAllBtn.type = 'button';
    this.replaceAllBtn.textContent = t('Replace All');
    this.replaceAllBtn.addEventListener('click', () => void this.replaceAllMatches());

    this.replaceRow.append(spacer, replaceBox, this.replaceOneBtn, this.replaceAllBtn);

    this.errorEl.className = 'neat-search-error';
    this.errorEl.setAttribute('role', 'alert');
    this.errorEl.hidden = true;

    this.element.append(findRow, this.replaceRow, this.errorEl);
    root.append(this.element);

    this.findInput.addEventListener('input', () => {
      this.callbacks.onHighlightChange?.();
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => void this.runSearch(true), 120);
    });

    this.element.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.close();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        event.stopPropagation();
        this.show(false);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'h') {
        event.preventDefault();
        event.stopPropagation();
        this.show(true);
        return;
      }
      if (event.key === 'Enter' && !event.isComposing) {
        if (event.target === this.findInput) {
          event.preventDefault();
          event.stopPropagation();
          void this.step(event.shiftKey ? -1 : 1);
        } else if (event.target === this.replaceInput) {
          event.preventDefault();
          event.stopPropagation();
          void this.replaceCurrent();
        }
      }
    });

    this.updateControls();
  }

  get open(): boolean {
    return !this.element.hidden;
  }

  activeHighlight(): SearchHighlight | null {
    const query = this.findInput.value;
    if (!this.open || !query) return null;
    return {
      query,
      caseSensitive: this.caseSensitive,
      wholeWord: this.wholeWord,
      regex: this.regex,
    };
  }

  show(expandReplace = false): void {
    this.element.hidden = false;
    this.setReplaceExpanded(expandReplace || this.replaceExpanded);
    this.findInput.focus({ preventScroll: true });
    this.findInput.select();
    this.callbacks.onHighlightChange?.();
    if (this.findInput.value) void this.runSearch(false);
  }

  close(): void {
    if (!this.open) return;
    clearTimeout(this.searchTimer);
    this.element.hidden = true;
    this.callbacks.onHighlightChange?.();
    this.callbacks.onClose();
  }

  invalidate(): void {
    if (this.open && this.findInput.value) {
      void this.runSearch(false);
    }
  }

  private setReplaceExpanded(expanded: boolean): void {
    this.replaceExpanded = expanded;
    this.replaceRow.hidden = !expanded;
    this.toggleReplaceBtn.classList.toggle('expanded', expanded);
    this.toggleReplaceBtn.setAttribute('aria-expanded', String(expanded));
  }

  private options(): SearchOptions {
    return {
      text: this.findInput.value,
      caseSensitive: this.caseSensitive,
      wholeWord: this.wholeWord,
      regex: this.regex,
      limit: 500,
    };
  }

  private async runSearch(autoLocate: boolean): Promise<void> {
    const query = this.findInput.value;
    const seq = ++this.searchSeq;
    this.errorEl.hidden = true;
    this.errorEl.textContent = '';

    if (!query) {
      this.matches = [];
      this.total = 0;
      this.truncated = false;
      this.activeIndex = -1;
      this.countEl.textContent = '';
      this.updateControls();
      return;
    }

    try {
      const result = await this.callbacks.search(this.options());
      if (seq !== this.searchSeq) return;
      this.matches = result.matches;
      this.total = result.total;
      this.truncated = result.truncated;
      if (this.matches.length === 0) {
        this.activeIndex = -1;
      } else if (autoLocate || this.activeIndex < 0 || this.activeIndex >= this.matches.length) {
        this.activeIndex = 0;
        if (autoLocate) {
          const hit = this.matches[0]!;
          await this.callbacks.locate(hit.row, hit.col, false);
        }
      }
      this.renderCount();
    } catch (err) {
      if (seq !== this.searchSeq) return;
      this.matches = [];
      this.total = 0;
      this.activeIndex = -1;
      this.countEl.textContent = '';
      this.errorEl.textContent = err instanceof Error ? err.message : String(err);
      this.errorEl.hidden = false;
    }
    this.updateControls();
  }

  private async step(delta: 1 | -1): Promise<void> {
    if (!this.findInput.value) return;
    if (!this.matches.length) {
      await this.runSearch(true);
      return;
    }
    this.activeIndex = (this.activeIndex + delta + this.matches.length) % this.matches.length;
    const hit = this.matches[this.activeIndex]!;
    try {
      await this.callbacks.locate(hit.row, hit.col, true);
      this.errorEl.hidden = true;
    } catch (err) {
      this.errorEl.textContent = err instanceof Error ? err.message : String(err);
      this.errorEl.hidden = false;
    }
    this.renderCount();
  }

  private async replaceCurrent(): Promise<void> {
    if (this.busy || !this.matches.length || !this.findInput.value) return;
    const index = Math.max(0, Math.min(this.activeIndex, this.matches.length - 1));
    const hit = this.matches[index]!;
    this.busy = true;
    this.updateControls();
    try {
      await this.callbacks.replaceOne(hit, this.options(), this.replaceInput.value);
      await this.runSearch(false);
      if (this.matches.length) {
        this.activeIndex = Math.min(index, this.matches.length - 1);
        const nextHit = this.matches[this.activeIndex]!;
        await this.callbacks.locate(nextHit.row, nextHit.col);
        this.renderCount();
      }
    } catch (err) {
      this.errorEl.textContent = err instanceof Error ? err.message : String(err);
      this.errorEl.hidden = false;
    } finally {
      this.busy = false;
      this.updateControls();
    }
  }

  private async replaceAllMatches(): Promise<void> {
    if (this.busy || !this.findInput.value) return;
    this.busy = true;
    this.updateControls();
    try {
      await this.callbacks.replaceAll(this.options(), this.replaceInput.value);
      await this.runSearch(false);
    } catch (err) {
      this.errorEl.textContent = err instanceof Error ? err.message : String(err);
      this.errorEl.hidden = false;
    } finally {
      this.busy = false;
      this.updateControls();
    }
  }

  private renderCount(): void {
    if (!this.findInput.value) {
      this.countEl.textContent = '';
      return;
    }
    if (this.total === 0) {
      this.countEl.textContent = t('0 matches');
      return;
    }
    const suffix = this.truncated ? '+' : '';
    const pos = this.activeIndex >= 0 ? this.activeIndex + 1 : 1;
    this.countEl.textContent = `${pos} / ${this.total.toLocaleString()}${suffix}`;
  }

  private updateControls(): void {
    const hasMatches = this.matches.length > 0;
    const hasQuery = Boolean(this.findInput.value);
    this.prevBtn.disabled = !hasMatches || this.busy;
    this.nextBtn.disabled = !hasMatches || this.busy;
    this.replaceOneBtn.disabled = !hasMatches || this.busy;
    this.replaceAllBtn.disabled = !hasQuery || this.busy;
  }
}
