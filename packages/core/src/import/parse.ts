import { Readable } from "node:stream";
import { crc32, inflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { ValidationError } from "../errors.js";
import { unneutralize } from "../export/neutralize.js";
import type { ImportDef } from "../module.js";

export const MAX_DATA_ROWS = 5000;
export const MAX_COLUMNS = 200;
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export type ParsedSheet = { headers: string[]; rows: string[][] };

const tooManyRows = () => new ValidationError([{ path: "rows", message: "too_many_rows" }]);

const tooManyColumns = () => new ValidationError([{ path: "file", message: "too_many_columns" }]);

/** Row 1 is the header; every later row is padded or cut to the header width. Accumulates up to the data-row cap. */
class SheetBuilder {
  /** `ragged`: no header row; every sheet row from row 1 is data, kept as is (trailing empties trimmed). */
  constructor(private readonly ragged = false) {}

  private header: string[] | null = null;
  private readonly data: string[][] = [];
  // Blank rows past the cap are only counted: a later non-blank row proves the sheet is too long.
  private overflowBlanks = 0;

  /**
   * How many cells of a row are worth reading: parsers stop collecting past this, so a sheet that
   * is wide but short never allocates its width (every data row is cut to the header width anyway).
   */
  limitFor(rowNumber: number): number {
    if (this.ragged) return MAX_COLUMNS;
    return rowNumber === 1 ? MAX_COLUMNS : (this.header?.length ?? 0);
  }

  /** A non-empty cell past the header cap makes the header itself too wide. */
  dropped(rowNumber: number, value: string): void {
    if ((this.ragged || rowNumber === 1) && value !== "") throw tooManyColumns();
  }

  /** `rowNumber` is 1-based, so skipped (empty) sheet rows keep their place. */
  add(rowNumber: number, cells: string[]): void {
    if (this.ragged) {
      this.addAt(rowNumber - 1, cells);
      return;
    }
    if (this.header === null) {
      if (rowNumber > 1) this.header = [];
      else {
        this.header = trimTrailingEmpty(cells);
        if (this.header.length > MAX_COLUMNS) throw tooManyColumns();
        return;
      }
    }
    this.addAt(rowNumber - 2, cells);
  }

  /** `before` is how many data rows precede this one in the sheet. */
  private addAt(before: number, cells: string[]): void {
    // Row numbers come from the file and may be sparse: fill the gap arithmetically, never row by row.
    const gap = Math.max(0, before - (this.data.length + this.overflowBlanks));
    const fill = Math.min(gap, MAX_DATA_ROWS - this.data.length);
    for (let i = 0; i < fill; i++) this.data.push([]);
    this.overflowBlanks += gap - fill;
    this.push(cells);
  }

  private push(cells: string[]): void {
    const blank = cells.every((c) => c === "");
    if (this.data.length >= MAX_DATA_ROWS) {
      if (!blank) throw tooManyRows();
      this.overflowBlanks++;
      return;
    }
    this.data.push(cells);
  }

  finish(): ParsedSheet {
    if (this.ragged) {
      const rows = this.data.map(trimTrailingEmpty);
      while (rows.length > 0 && rows[rows.length - 1]!.length === 0) rows.pop();
      return { headers: [], rows };
    }
    const headers = this.header ?? [];
    const rows = this.data.map((r) => headers.map((_, i) => r[i] ?? ""));
    while (rows.length > 0 && rows[rows.length - 1]!.every((c) => c === "")) rows.pop();
    return { headers, rows };
  }
}

function trimTrailingEmpty(cells: string[]): string[] {
  let end = cells.length;
  while (end > 0 && cells[end - 1] === "") end--;
  return cells.slice(0, end);
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    if ("result" in v) return cellText(v.result as ExcelJS.CellValue);
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v) return cellText(v.text as ExcelJS.CellValue);
    return "";
  }
  return String(v);
}

const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_ENTRIES = 100;
const tooLarge = () => new ValidationError([{ path: "file", message: "too_large" }]);

/**
 * exceljs spools a worksheet to a temp file and caches shared strings in memory before the row cap
 * can act, so a zip bomb is bounded here instead. Sizes in the central directory can be forged, so
 * every listed entry is actually inflated under a hard output limit and returned for re-packing.
 */
function boundedEntries(data: Uint8Array): ZipEntry[] {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw tooLarge();
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES || count === 0xffff || at === 0xffffffff) throw tooLarge();
  let total = 0;
  const out: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw tooLarge();
    const method = buf.readUInt16LE(at + 10);
    const compSize = buf.readUInt32LE(at + 20);
    const local = buf.readUInt32LE(at + 42);
    const next = at + 46 + buf.readUInt16LE(at + 28) + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw tooLarge();
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (start + compSize > buf.length) throw tooLarge();
    const body = buf.subarray(start, start + compSize);
    const limit = Math.min(MAX_ENTRY_BYTES, MAX_TOTAL_BYTES - total);
    let inflated: Buffer;
    if (method === 0) {
      if (body.length > limit) throw tooLarge();
      inflated = body;
    } else if (method === 8) {
      try {
        inflated = inflateRawSync(body, { maxOutputLength: limit });
      } catch {
        throw tooLarge();
      }
    } else throw tooLarge();
    total += inflated.length;
    if (total > MAX_TOTAL_BYTES) throw tooLarge();
    out.push({
      name: buf.toString("utf8", at + 46, at + 46 + buf.readUInt16LE(at + 28)),
      method,
      body,
      size: inflated.length,
      crc: crc32(inflated),
    });
    at = next;
  }
  return out;
}

type ZipEntry = { name: string; method: number; body: Buffer; size: number; crc: number };

/**
 * A zip of exactly the measured entries (original compressed bodies, sizes and CRC verified by the
 * inflate above), with no hidden local headers or trailing data. exceljs mis-reads a stored zip
 * when a spooled worksheet precedes workbook.xml, so the compression method is kept as is.
 */
function cleanZip(entries: ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  // Worksheets go last: exceljs fails with an undefined workbook when a sheet precedes workbook.xml,
  // and the order in files written by exceljs itself varies between runs.
  const isSheet = (e: ZipEntry) => Number(e.name.startsWith("xl/worksheets/"));
  const ordered = [...entries].sort((x, y) => isSheet(x) - isSheet(y));
  for (const e of ordered) {
    const name = Buffer.from(e.name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(e.method, 8);
    head.writeUInt32LE(e.crc, 14);
    head.writeUInt32LE(e.body.length, 18);
    head.writeUInt32LE(e.size, 22);
    head.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    head.copy(c, 6, 4, 30);
    c.writeUInt32LE(offset, 42);
    parts.push(head, name, e.body);
    central.push(c, name);
    offset += 30 + name.length + e.body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(ordered.length, 8);
  end.writeUInt16LE(ordered.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

async function parseXlsx(data: Uint8Array, ragged: boolean): Promise<ParsedSheet> {
  // exceljs streams local headers, so it must only ever see the archive the gate measured.
  const input = Readable.from([cleanZip(boundedEntries(data))]);
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(input, {
    // Shared strings and styles are needed to read text and recognise dates; the rest is skipped.
    sharedStrings: "cache",
    styles: "cache",
    hyperlinks: "ignore",
    worksheets: "emit",
  });
  const sheet = new SheetBuilder(ragged);
  try {
    for await (const ws of reader) {
      for await (const row of ws) {
        const values = row.values as ExcelJS.CellValue[];
        const limit = sheet.limitFor(row.number);
        // values is sparse and 1-based: a lone cell at XFD makes it 16385 long.
        const cells = Array.from({ length: Math.min(Math.max(values.length - 1, 0), limit) }, (_, i) =>
          unneutralize(cellText(values[i + 1] ?? null)),
        );
        for (let i = limit + 1; i < values.length; i++) {
          if (values[i] !== undefined) sheet.dropped(row.number, cellText(values[i] ?? null));
        }
        sheet.add(row.number, cells);
      }
      // Only the first worksheet is imported; returning here stops inflating the rest of the archive.
      break;
    }
  } finally {
    input.destroy();
  }
  return sheet.finish();
}

function detectDelimiter(text: string): "," | ";" {
  const end = text.search(/[\r\n]/);
  const line = end < 0 ? text : text.slice(0, end);
  let commas = 0;
  let semis = 0;
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === ",") commas++;
    else if (!quoted && ch === ";") semis++;
  }
  return semis > commas ? ";" : ",";
}

/** RFC 4180: quoted fields may hold the delimiter, doubled quotes and line breaks. */
function parseCsv(data: Uint8Array, ragged: boolean): ParsedSheet {
  // TextDecoder drops a leading BOM by default.
  const text = new TextDecoder("utf-8").decode(data);
  const delim = detectDelimiter(text);
  const sheet = new SheetBuilder(ragged);
  let rowNumber = 0;
  let cells: string[] = [];
  let field = "";
  let quoted = false;
  let started = false;

  const endField = () => {
    // Fields are still consumed past the limit to find the row end, but never stored.
    if (cells.length < sheet.limitFor(rowNumber + 1)) cells.push(unneutralize(field));
    else sheet.dropped(rowNumber + 1, field);
    field = "";
  };
  const endRow = () => {
    endField();
    sheet.add(++rowNumber, cells);
    cells = [];
    started = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      started = true;
    } else if (ch === delim) {
      started = true;
      endField();
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else {
      started = true;
      field += ch;
    }
  }
  if (started || field !== "" || cells.length > 0) endRow();
  return sheet.finish();
}

/**
 * `ragged: true` is for files that are not a plain table (a bank statement starts with a title row):
 * `headers` is empty and `rows` holds every sheet row as it is, with no cut to a header width.
 */
export async function parseSpreadsheet(
  data: Uint8Array,
  mime: string,
  opts?: { ragged?: boolean },
): Promise<ParsedSheet> {
  const ragged = opts?.ragged === true;
  if (mime === XLSX_MIME) return parseXlsx(data, ragged);
  if (mime === "text/csv") return parseCsv(data, ragged);
  throw new ValidationError([{ path: "file", message: "type_rejected" }]);
}

export function normalizeHeader(h: string): string {
  // NFD does not decompose "đ", so it is mapped by hand.
  return h
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/g, "d");
}

export function mapHeaders(def: ImportDef<string, unknown>, headers: string[]): Record<string, number> {
  const normalized = headers.map(normalizeHeader);
  const map: Record<string, number> = {};
  const missing: { path: string; message: string }[] = [];
  for (const col of def.columns) {
    const aliases = new Set(col.headers.map(normalizeHeader));
    const at = normalized.findIndex((h) => aliases.has(h));
    if (at < 0) missing.push({ path: col.key, message: "missing_column" });
    else map[col.key] = at;
  }
  if (missing.length > 0) throw new ValidationError(missing);
  return map;
}
