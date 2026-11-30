/**
 * Small dependency-free CSV helpers used by the data export/import routes.
 *
 * Supports quoted fields, escaped (`""`) quotes, embedded commas/newlines,
 * CRLF and LF line endings, and a leading UTF-8 BOM on input or output.
 */

export class CsvParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvParseError";
  }
}

export type CsvCell = string | number | boolean | Date | null | undefined;

/** Parse CSV text into rows of raw string cells. Blank lines are ignored. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let index = 0;

  while (index < text.length) {
    const char = text[index];

    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        quoted = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }

    if (char === '"') {
      if (field.length === 0) {
        quoted = true;
        index += 1;
        continue;
      }
      throw new CsvParseError(`Unexpected quote in column ${row.length + 1} of row ${rows.length + 1}`);
    }

    if (char === ",") {
      row.push(field);
      field = "";
      index += 1;
      continue;
    }

    if (char === "\r" || char === "\n") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
      index += 1;
      continue;
    }

    field += char;
    index += 1;
  }

  if (quoted) {
    throw new CsvParseError("A quoted field is missing its closing quote");
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

/**
 * Parse CSV text into an array of header-keyed records. The first non-empty
 * row supplies the headers; duplicate headers get a numeric suffix.
 */
export function parseCsvRecords(input: string): { headers: string[]; records: Array<Record<string, string>> } {
  const rows = parseCsv(input);
  if (rows.length === 0) return { headers: [], records: [] };

  const used = new Map<string, number>();
  const headers = rows[0].map((header, index) => {
    const base = header.trim() || `column_${index + 1}`;
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });

  const records = rows.slice(1).map((cells) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = cells[index] ?? "";
    });
    return record;
  });

  return { headers, records };
}

function escapeCell(cell: CsvCell): string {
  if (cell == null) return "";
  const value = cell instanceof Date ? cell.toISOString() : String(cell);
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** Stringify rows (objects or arrays) as CSV with CRLF line endings. */
export function stringifyCsv(
  rows: Array<Record<string, CsvCell> | CsvCell[]>,
  options: { columns?: string[]; includeHeader?: boolean; bom?: boolean } = {},
): string {
  const columns = options.columns;
  const matrix = rows.map((row) =>
    Array.isArray(row) ? row : (columns ?? Object.keys(row)).map((key) => row[key]),
  );

  const lines: string[] = [];
  if (columns && options.includeHeader !== false) {
    lines.push(columns.map(escapeCell).join(","));
  }
  for (const cells of matrix) {
    lines.push(cells.map(escapeCell).join(","));
  }

  return `${options.bom ? "\uFEFF" : ""}${lines.join("\r\n")}`;
}
