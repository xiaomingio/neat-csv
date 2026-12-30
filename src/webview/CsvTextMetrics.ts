/*
Measure CSV alignment and rectangular selections with the editor font in CSS pixels.
*/
const ASCII_ONLY = /^[\x20-\x7e]*$/;

export class CsvTextMetrics {
  private readonly context = document.createElement('canvas').getContext('2d')!;
  private readonly style: CSSStyleDeclaration;
  private readonly cache = new Map<string, number>();
  private probe?: HTMLSpanElement;
  private detachQueued = false;
  readonly tabWidth: number;
  constructor(element: HTMLElement, tabSize: number) {
    this.style = getComputedStyle(element);
    this.context.font = `${this.style.fontStyle} ${this.style.fontWeight} ${this.style.fontSize} ${this.style.fontFamily}`;
    this.context.fontKerning = 'none';
    this.tabWidth = this.context.measureText(' '.repeat(tabSize)).width;
  }
  width(text: string): number {
    return text.split('\t').reduce((sum, part, index) => sum + this.measurePart(part) + (index ? this.tabWidth : 0), 0);
  }
  private measurePart(part: string): number {
    if (!part) return 0;
    const cached = this.cache.get(part);
    if (cached !== undefined) return cached;
    const measured = ASCII_ONLY.test(part) ? this.context.measureText(part).width : this.measureDom(part);
    this.cache.set(part, measured);
    return measured;
  }
  /** Measure non-ASCII text (emoji, CJK, symbols) with a real DOM span so fallback-font metrics match Blink layout exactly. */
  private measureDom(part: string): number {
    if (!this.probe) {
      const span = document.createElement('span');
      span.setAttribute('aria-hidden', 'true');
      span.style.cssText = 'position:fixed;top:-9999px;left:-9999px;visibility:hidden;pointer-events:none;white-space:pre;padding:0;margin:0;border:0;';
      span.style.font = `${this.style.fontStyle} ${this.style.fontWeight} ${this.style.fontSize} ${this.style.fontFamily}`;
      span.style.fontKerning = this.style.fontKerning || 'none';
      span.style.fontVariantLigatures = this.style.fontVariantLigatures || 'none';
      span.style.letterSpacing = this.style.letterSpacing;
      document.body.append(span);
      this.probe = span;
      if (!this.detachQueued) {
        this.detachQueued = true;
        queueMicrotask(() => {
          this.probe?.remove();
          this.probe = undefined;
          this.detachQueued = false;
        });
      }
    }
    this.probe.textContent = part;
    return this.probe.getBoundingClientRect().width;
  }
}
