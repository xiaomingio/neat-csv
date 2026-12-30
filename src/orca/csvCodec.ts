/*
Pure browser CSV/TSV codec: delimiter & newline detection, RFC 4180 parsing,
and serialization without any Node worker_threads or filesystem dependency.
*/

export type ParsedCsv = {
  rows: string[][];
  delimiter: string;
  newline: string;
  trailingNewline: boolean;
  hasBom: boolean;
};

const CANDIDATE_DELIMITERS = [',', '\t', ';', '|'];

export function detectNewline(text: string): string {
  const sample = text.slice(0, 65_536);
  const crlf = sample.indexOf('\r\n');
  if (crlf !== -1) return '\r\n';
  const lf = sample.indexOf('\n');
  const cr = sample.indexOf('\r');
  if (lf !== -1 && (cr === -1 || lf < cr)) return '\n';
  if (cr !== -1) return '\r';
  return '\n';
}

export function detectDelimiter(text: string): string {
  const sample = text.slice(0, 65_536);
  const lines: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < sample.length && lines.length < 20; i++) {
    const ch = sample[i]!;
    if (ch === '"') {
      if (quoted && sample[i + 1] === '"') {
        current += '""';
        i++;
      } else {
        quoted = !quoted;
        current += ch;
      }
    } else if (!quoted && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && sample[i + 1] === '\n') i++;
      if (current.trim().length > 0) lines.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0 && lines.length < 20) lines.push(current);
  if (!lines.length) return ',';

  let best = ',';
  let bestScore = -1;
  for (const delimiter of CANDIDATE_DELIMITERS) {
    const counts = lines.map(line => countDelimiterOutsideQuotes(line, delimiter));
    const max = Math.max(...counts);
    if (max === 0) continue;
    const min = Math.min(...counts);
    const consistent = counts.filter(c => c === counts[0]).length;
    const score = consistent * 100 + max * 10 - (max - min) * 20;
    if (score > bestScore) {
      bestScore = score;
      best = delimiter;
    }
  }
  return best;
}

function countDelimiterOutsideQuotes(line: string, delimiter: string): number {
  let count = 0;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted && ch === delimiter) {
      count++;
    }
  }
  return count;
}

export function parseCsv(raw: string, delimiterOverride?: string): ParsedCsv {
  const hasBom = raw.charCodeAt(0) === 0xfeff;
  const text = hasBom ? raw.slice(1) : raw;
  const delimiter = delimiterOverride || detectDelimiter(text);
  const newline = detectNewline(text);
  if (text.length === 0) {
    return { rows: [], delimiter, newline, trailingNewline: false, hasBom };
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let fieldStart = true;
  let i = 0;
  const len = text.length;
  let trailingNewline = false;

  while (i < len) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          quoted = false;
          i++;
        }
      } else {
        field += ch;
        i++;
      }
      continue;
    }

    if (fieldStart && ch === '"') {
      quoted = true;
      fieldStart = false;
      i++;
      continue;
    }

    if (ch === delimiter) {
      row.push(field);
      field = '';
      fieldStart = true;
      i++;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      fieldStart = true;
      if (ch === '\r' && text[i + 1] === '\n') i += 2;
      else i++;
      trailingNewline = i === len;
      continue;
    }

    field += ch;
    fieldStart = false;
    i++;
  }

  if (!trailingNewline) {
    row.push(field);
    rows.push(row);
  }

  return { rows, delimiter, newline, trailingNewline, hasBom };
}

export function formatCell(value: string, delimiter: string): string {
  const needsQuote =
    value.includes(delimiter) ||
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r');
  if (!needsQuote) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

export function serializeRecord(fields: readonly string[], delimiter: string): string {
  return fields.map(field => formatCell(field, delimiter)).join(delimiter);
}

export function serializeCsv(
  rows: readonly (readonly string[])[],
  delimiter: string,
  newline: string,
  options: { trailingNewline?: boolean; hasBom?: boolean } = {},
): string {
  if (!rows.length) return options.hasBom ? '\uFEFF' : '';
  const body = rows.map(row => serializeRecord(row, delimiter)).join(newline);
  const suffix = options.trailingNewline ? newline : '';
  return `${options.hasBom ? '\uFEFF' : ''}${body}${suffix}`;
}

export function parseClipboardGrid(text: string): string[][] {
  if (!text) return [['']];
  const parsed = parseCsv(text, '\t');
  return parsed.rows.length ? parsed.rows : [['']];
}
