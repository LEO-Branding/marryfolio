import ExcelJS from "exceljs";
import type { ResolvedColumn } from "./columns.js";
import { neutralizeFormula } from "./neutralize.js";

const DATE_FMT = "dd/mm/yyyy";
const DATETIME_FMT = "dd/mm/yyyy hh:mm";

/**
 * Excel dates carry no zone, so the tenant's wall-clock time is stored as if it were UTC:
 * exceljs serializes UTC fields, and the sheet then shows the tenant's local time.
 */
function wallClockAsUtc(d: Date, tz: string): Date {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((x) => [x.type, Number(x.value)]),
  ) as Record<string, number>;
  return new Date(Date.UTC(p.year!, p.month! - 1, p.day!, p.hour, p.minute, p.second));
}

export async function toXlsx(
  columns: ResolvedColumn[],
  rows: Record<string, unknown>[],
  opts: { sheetName: string; tz: string },
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(opts.sheetName, { views: [{ state: "frozen", ySplit: 1 }] });
  const header = ws.addRow(columns.map((c) => neutralizeFormula(c.header)));
  header.font = { bold: true };

  for (const row of rows) {
    const added = ws.addRow(
      columns.map((c) => {
        const v = row[c.key];
        if (v === null || v === undefined) return null;
        if (v instanceof Date) {
          const w = wallClockAsUtc(v, opts.tz);
          return c.kind === "date" ? new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate())) : w;
        }
        if (typeof v === "number") return v;
        return neutralizeFormula(String(v));
      }),
    );
    columns.forEach((c, i) => {
      if (row[c.key] instanceof Date) added.getCell(i + 1).numFmt = c.kind === "date" ? DATE_FMT : DATETIME_FMT;
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
