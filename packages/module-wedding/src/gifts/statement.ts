import { ValidationError } from "@app/core";
import { normalizeHeader, type ParsedSheet } from "@app/core/import";

export type StatementError = "bad_date" | "bad_amount" | "bad_direction" | "empty_note";

export type StatementRow = {
  /** 1-based spreadsheet row. */
  line: number;
  /** YYYY-MM-DD */
  date: string;
  amount: number;
  note: string;
  payerName: string | null;
  bankRef: string | null;
};

export type StatementParse = {
  rows: StatementRow[];
  skipped: number;
  errors: { line: number; message: StatementError }[];
};

type Key = "date" | "credit" | "debit" | "amount" | "direction" | "note" | "ref" | "payer";

export const STATEMENT_HEADER_ALIASES: Record<Key, readonly string[]> = {
  date: [
    "ngay giao dich", "ngay gd", "ngay", "ngay hieu luc", "ngay ghi so", "thoi gian giao dich", "thoi gian",
    "transaction date", "tnx date", "date", "posting date", "value date", "取引日", "日付", "お取引日", "年月日",
  ],
  credit: [
    "so tien ghi co", "ghi co", "phat sinh co", "so tien vao", "tien vao", "credit", "credit amount", "入金",
    "入金額", "入金金額", "お預入れ金額", "お預入金額", "預入金額", "お預り金額", "預り金額",
  ],
  debit: [
    "so tien ghi no", "ghi no", "phat sinh no", "so tien ra", "tien ra", "debit", "debit amount", "出金",
    "出金額", "出金金額", "お引出し金額", "お引出金額", "引出金額", "お支払金額", "支払金額",
  ],
  amount: ["so tien", "so tien giao dich", "amount", "transaction amount", "金額", "取引金額"],
  // Only headers that name the debit/credit split: "Loại GD" / "Transaction type" usually hold a description
  // ("Chuyển khoản", "IBFT"), and reading those as a direction would reject every row of a file that imports today.
  direction: [
    "c d", "d c", "cr dr", "dr cr", "no co", "co no", "ghi no ghi co", "debit credit", "credit debit", "貸借", "入出金区分",
  ],
  note: [
    "noi dung", "noi dung giao dich", "noi dung chuyen khoan", "mo ta", "dien giai", "chi tiet giao dich",
    "noi dung chi tiet", "transactions in detail", "description", "transaction details", "details", "remark", "remarks", "摘要", "内容",
    "お取引内容", "取引内容",
  ],
  ref: [
    "so tham chieu", "ma giao dich", "so but toan", "ma gd", "so ct", "reference", "reference no", "ref no",
    "transaction id", "transaction no", "取引番号", "お取引番号",
  ],
  payer: [
    "ten nguoi chuyen", "nguoi chuyen", "ten tai khoan doi ung", "tai khoan doi ung", "doi ung", "remitter",
    "sender", "counterparty", "振込人", "振込依頼人", "振込依頼人名", "お振込人", "依頼人名", "ご依頼人", "ご依頼人名",
  ],
};

const HEADER_SCAN_ROWS = 30;
const NOTE_MAX = 500;
const PAYER_MAX = 200;
const REF_MAX = 100;

// Aliases go through the same cleaning as the file's headers, so one with a voiced kana (dakuten) still matches.
const aliasToKey = new Map<string, Key>();
for (const [key, aliases] of Object.entries(STATEMENT_HEADER_ALIASES) as [Key, readonly string[]][]) {
  for (const a of aliases) aliasToKey.set(cleanHeader(a), key);
}

export function cleanHeader(text: string): string {
  return normalizeHeader(text)
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function headerKey(cell: string): Key | undefined {
  const whole = aliasToKey.get(cleanHeader(cell));
  if (whole) return whole;
  // Bilingual bank headers ("Ngày GD/ TNX Date") carry one alias per part.
  for (const part of cell.split(/[/\r\n]+/)) {
    const key = aliasToKey.get(cleanHeader(part));
    if (key) return key;
  }
  return undefined;
}

const CREDIT_VALUES = new Set(["c", "cr", "co", "credit", "+", "ghi co", "in", "入金", "貸"]);
const DEBIT_VALUES = new Set(["d", "dr", "no", "debit", "-", "ghi no", "out", "出金", "借"]);

function classifyDirection(raw: string): "credit" | "debit" | null {
  const v = normalizeHeader(raw).replace(/\s+/g, " ").trim();
  if (CREDIT_VALUES.has(v)) return "credit";
  if (DEBIT_VALUES.has(v)) return "debit";
  return null;
}

export function cleanText(raw: string, max: number): string {
  return raw
    .replace(/[\t\n\r]/g, " ")
    // eslint-disable-next-line no-control-regex -- stripping control characters is the purpose
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function parseAmount(raw: string): number | null {
  let s = raw.replace(/vnd|vnđ|[đ₫]/gi, "").replace(/\s+/g, "");
  let negative = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    negative = true;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  let fractionSep: string | null = null;
  const fraction = /([.,])(\d{1,2})$/.exec(s);
  if (fraction) {
    // VND has no minor unit, so only an all-zero fraction is accepted.
    if (!/^0+$/.test(fraction[2]!)) return null;
    fractionSep = fraction[1]!;
    s = s.slice(0, fraction.index);
  }
  if (!/^\d+$/.test(s)) {
    // Grouped thousands must use one separator, and it cannot double as the fraction separator.
    const grouped = /^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/.exec(s);
    if (!grouped || grouped[1] === fractionSep) return null;
    s = s.replace(/[.,]/g, "");
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n)) return null;
  return negative ? -n : n;
}

function validYmd(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function parseStatementDate(raw: string): string | null {
  const s = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(s);
  if (iso) return validYmd(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  // Year first is unambiguous; Japanese banks write 2027/04/10.
  const ymd = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?:\s.*)?$/.exec(s);
  if (ymd) return validYmd(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  // Otherwise day first only: guessing mm/dd would silently misdate real transfers.
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:\s.*)?$/.exec(s);
  if (dmy) return validYmd(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  return null;
}

function findHeader(all: string[][]): { at: number; cols: Partial<Record<Key, number>> } | null {
  for (let i = 0; i < Math.min(all.length, HEADER_SCAN_ROWS); i++) {
    const cols: Partial<Record<Key, number>> = {};
    all[i]!.forEach((cell, idx) => {
      const key = headerKey(cell);
      if (key && cols[key] === undefined) cols[key] = idx;
    });
    if (cols.date !== undefined && cols.note !== undefined && (cols.credit !== undefined || cols.amount !== undefined)) {
      return { at: i, cols };
    }
  }
  return null;
}

export function parseStatement(sheet: ParsedSheet): StatementParse {
  const all = [sheet.headers, ...sheet.rows];
  const header = findHeader(all);
  if (!header) throw new ValidationError([{ path: "file", message: "statement_header_not_found" }]);
  const { cols } = header;
  const amountCol = cols.credit ?? cols.amount!;
  // A dedicated credit column already says the money came in, so the direction column only matters for a signless amount.
  const directionCol = cols.credit === undefined ? cols.direction : undefined;
  const cell = (row: string[], col: number | undefined) => (col === undefined ? "" : (row[col] ?? ""));

  const out: StatementParse = { rows: [], skipped: 0, errors: [] };
  for (let i = header.at + 1; i < all.length; i++) {
    const row = all[i]!;
    if (row.every((c) => c.trim() === "")) continue;
    const line = i + 1;

    const rawAmount = cell(row, amountCol).trim();
    // A dash is the usual placeholder on rows that have no credit.
    if (rawAmount === "" || /^[-—–]+$/.test(rawAmount)) {
      out.skipped++;
      continue;
    }
    if (directionCol !== undefined) {
      const direction = classifyDirection(cell(row, directionCol));
      if (direction === "debit") {
        out.skipped++;
        continue;
      }
      if (direction === null) {
        out.errors.push({ line, message: "bad_direction" });
        continue;
      }
    }
    const amount = parseAmount(rawAmount);
    if (amount === null) {
      out.errors.push({ line, message: "bad_amount" });
      continue;
    }
    if (amount <= 0) {
      out.skipped++;
      continue;
    }
    const date = parseStatementDate(cell(row, cols.date));
    if (date === null) {
      out.errors.push({ line, message: "bad_date" });
      continue;
    }
    out.rows.push({
      line,
      date,
      amount,
      note: cleanText(cell(row, cols.note), NOTE_MAX),
      payerName: cleanText(cell(row, cols.payer), PAYER_MAX) || null,
      bankRef: cleanText(cell(row, cols.ref), REF_MAX) || null,
    });
  }
  return out;
}
