import { formatDateIn, formatDateTimeIn } from "@app/shared/format";
import type { ResolvedColumn } from "./columns.js";
import { neutralizeFormula } from "./neutralize.js";

function cellText(col: ResolvedColumn, v: unknown, tz: string): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return col.kind === "date" ? formatDateIn(v, tz) : formatDateTimeIn(v, tz);
  if (typeof v === "number" || typeof v === "bigint") return String(v);
  return neutralizeFormula(String(v));
}

const BOM = String.fromCharCode(0xfeff);
const quote = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

/** UTF-8 BOM so Excel detects the encoding; CRLF line ends per RFC 4180. */
export function toCsv(columns: ResolvedColumn[], rows: Record<string, unknown>[], tz: string): string {
  const lines = [columns.map((c) => quote(neutralizeFormula(c.header)))];
  for (const row of rows) lines.push(columns.map((c) => quote(cellText(c, row[c.key], tz))));
  return `${BOM}${lines.map((l) => l.join(",")).join("\r\n")}\r\n`;
}
