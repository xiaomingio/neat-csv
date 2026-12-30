/*
Canvas 2D 95th-percentile column width measurement with lazy locking.
*/
export type RowDensity = 'comfortable' | 'compact' | 'ultra';

export const DENSITY_ROW_HEIGHT: Record<RowDensity, number> = {
  comfortable: 36,
  compact: 28,
  ultra: 22,
};

export const MIN_COLUMN_WIDTH: Record<RowDensity, number> = {
  comfortable: 72,
  compact: 64,
  ultra: 56,
};

export const MAX_COLUMN_WIDTH: Record<RowDensity, number> = {
  comfortable: 560,
  compact: 480,
  ultra: 400,
};

let cachedContext: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (cachedContext !== undefined) return cachedContext;
  if (typeof document === 'undefined') {
    cachedContext = null;
    return null;
  }
  cachedContext = document.createElement('canvas').getContext('2d');
  return cachedContext;
}

function measureTextPx(text: string, font: string): number {
  const ctx = getMeasureContext();
  if (!ctx) return text.length * 7.5;
  ctx.font = font;
  return ctx.measureText(text).width;
}

function headerLimits(density: RowDensity): {
  headerChrome: number;
  headerCap: number;
} {
  if (density === 'ultra') {
    return { headerChrome: 72, headerCap: 280 };
  }
  if (density === 'compact') {
    return { headerChrome: 76, headerCap: 320 };
  }
  return { headerChrome: 82, headerCap: 360 };
}

export function measureColumnP95Width(
  header: string,
  values: string[],
  density: RowDensity = 'compact',
  fontFamily?: string,
): { width: number; hasContent: boolean } {
  const minW = MIN_COLUMN_WIDTH[density];
  const maxW = MAX_COLUMN_WIDTH[density];
  const family = fontFamily || 'system-ui, -apple-system, sans-serif';
  const fontSize = density === 'comfortable' ? 13 : 12;
  const headerFont = `600 ${fontSize}px ${family}`;
  const cellFont = `400 ${fontSize}px ${family}`;
  const { headerChrome, headerCap } = headerLimits(density);

  const cellPadding = density === 'ultra' ? 12 : density === 'compact' ? 18 : 24;
  const maxTextChars = density === 'ultra' ? 64 : density === 'compact' ? 80 : 96;

  const nonEmpty: string[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? '';
    if (v.trim() !== '') nonEmpty.push(v);
  }

  const sampleLimit = Math.min(nonEmpty.length, 160);
  const step = nonEmpty.length > sampleLimit ? Math.floor(nonEmpty.length / sampleLimit) : 1;
  const widths: number[] = [];

  for (let i = 0; i < nonEmpty.length && widths.length < sampleLimit; i += step) {
    const text = nonEmpty[i]!;
    const firstLine = text.split(/\r?\n/)[0] ?? '';
    const clamped = firstLine.length > maxTextChars ? firstLine.slice(0, maxTextChars) : firstLine;
    widths.push(measureTextPx(clamped, cellFont) + cellPadding);
  }

  widths.sort((a, b) => a - b);
  const hasContent = widths.length > 0;
  const p95Index = Math.min(widths.length - 1, Math.floor(widths.length * 0.95));
  const contentWidth = hasContent ? widths[p95Index]! : minW;
  const baseContentWidth = Math.max(minW, contentWidth);

  const headerIdealWidth = measureTextPx(header, headerFont) + headerChrome;
  const effectiveHeaderWidth = Math.min(headerIdealWidth, headerCap);

  const target = Math.max(baseContentWidth, effectiveHeaderWidth);
  return {
    width: Math.max(minW, Math.min(maxW, Math.ceil(target))),
    hasContent,
  };
}
