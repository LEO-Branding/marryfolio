import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type { ResolvedColumn } from "./columns.js";
import { toCsv } from "./csv.js";
import { neutralizeFormula, unneutralize } from "./neutralize.js";
import { toXlsx } from "./xlsx.js";

const TZ = "Asia/Ho_Chi_Minh";
const textCol: ResolvedColumn[] = [{ key: "name", header: "Tên" }];

async function firstDataCell(buf: Buffer, col = 1) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb.worksheets[0]!.getRow(2).getCell(col);
}

describe("neutralize", () => {
  it("prefixes a quote on formula triggers and unneutralize reverses exactly one", () => {
    for (const v of ["=1+1", "+1", "-1", "@a", "\tx", "\rx"]) {
      expect(neutralizeFormula(v)).toBe(`'${v}`);
      expect(unneutralize(`'${v}`)).toBe(v);
    }
    expect(neutralizeFormula("plain")).toBe("plain");
    expect(unneutralize("'plain")).toBe("'plain");
    expect(unneutralize("''=1")).toBe("''=1");
  });
});

describe("export", () => {
  it("neutralizes formula-like cells in csv and xlsx", async () => {
    expect(toCsv(textCol, [{ name: "=1+1" }], TZ)).toContain("\r\n'=1+1\r\n");
    const cell = await firstDataCell(await toXlsx(textCol, [{ name: "=1+1" }], { sheetName: "S", tz: TZ }));
    expect(cell.value).toBe("'=1+1");
    expect(cell.formula).toBeUndefined();
  });

  it("csv starts with BOM and quotes commas, quotes and newlines", () => {
    const out = toCsv(textCol, [{ name: 'a,b' }, { name: 'say "hi"' }, { name: "l1\nl2" }], TZ);
    expect(out.startsWith(String.fromCharCode(0xfeff) + "Tên\r\n")).toBe(true);
    expect(out).toContain('"a,b"\r\n');
    expect(out).toContain('"say ""hi"""\r\n');
    expect(out).toContain('"l1\nl2"\r\n');
  });

  it("csv formats dates in the tenant timezone and leaves numbers raw", () => {
    const cols: ResolvedColumn[] = [
      { key: "d", header: "D", kind: "date" },
      { key: "t", header: "T", kind: "datetime" },
      { key: "n", header: "N", kind: "number" },
    ];
    const d = new Date("2026-01-31T17:30:00Z");
    expect(toCsv(cols, [{ d, t: d, n: 1234.5 }], TZ)).toContain("01/02/2026,01/02/2026 00:30,1234.5\r\n");
  });

  it("xlsx stores Vietnamese text and tenant-tz dates", async () => {
    const cols: ResolvedColumn[] = [
      { key: "note", header: "Ghi chú" },
      { key: "at", header: "Lúc", kind: "datetime" },
      { key: "day", header: "Ngày", kind: "date" },
    ];
    const at = new Date("2026-01-31T17:30:00Z");
    const buf = await toXlsx(cols, [{ note: "Ghi chú tiếng Việt", at, day: at }], { sheetName: "S", tz: TZ });
    expect((await firstDataCell(buf, 1)).value).toBe("Ghi chú tiếng Việt");
    const dt = await firstDataCell(buf, 2);
    expect(dt.numFmt).toBe("dd/mm/yyyy hh:mm");
    expect((dt.value as Date).toISOString()).toBe("2026-02-01T00:30:00.000Z");
    const day = await firstDataCell(buf, 3);
    expect(day.numFmt).toBe("dd/mm/yyyy");
    expect((day.value as Date).toISOString()).toBe("2026-02-01T00:00:00.000Z");
  });

  it("xlsx has a bold header and a frozen first row", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await toXlsx(textCol, [], { sheetName: "S", tz: TZ })) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect(ws.getRow(1).getCell(1).font?.bold).toBe(true);
    expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 1 });
  });
});
