import { crc32, deflateRawSync } from "node:zlib";
import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { toXlsx } from "../export/xlsx.js";
import { ValidationError } from "../errors.js";
import type { ImportDef } from "../module.js";
import { unneutralize } from "../export/neutralize.js";
import { mapHeaders, normalizeHeader, parseSpreadsheet } from "./parse.js";

// Pass-through spy: only counts calls, so the other tests in this file see the real function.
vi.mock("../export/neutralize.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../export/neutralize.js")>();
  return { ...actual, unneutralize: vi.fn(actual.unneutralize) };
});

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const csv = (s: string) => new TextEncoder().encode(s);

async function xlsxOf(build: (ws: ExcelJS.Worksheet) => void): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  build(wb.addWorksheet("S"));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

async function tooMany(p: Promise<unknown>) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ValidationError);
  expect((err as ValidationError).issues).toEqual([{ path: "rows", message: "too_many_rows" }]);
}

describe("parseSpreadsheet", () => {
  it("formula cell imports its cached value", async () => {
    const data = await xlsxOf((ws) => {
      ws.addRow(["a"]);
      ws.addRow([{ formula: "1+1", result: 2 }]);
    });
    expect(await parseSpreadsheet(data, XLSX)).toEqual({ headers: ["a"], rows: [["2"]] });
  });

  it("export then import round-trips =1+1", async () => {
    const buf = await toXlsx([{ key: "n", header: "Tên" }], [{ n: "=1+1" }], { sheetName: "S", tz: "UTC" });
    expect(await parseSpreadsheet(new Uint8Array(buf), XLSX)).toEqual({ headers: ["Tên"], rows: [["=1+1"]] });
  });

  it("dates become ISO strings and rich text plain text", async () => {
    const data = await xlsxOf((ws) => {
      ws.addRow(["d", "r"]);
      ws.addRow([new Date(Date.UTC(2026, 0, 2, 3, 4, 5)), { richText: [{ text: "ab" }, { text: "c" }] }]);
    });
    expect(await parseSpreadsheet(data, XLSX)).toEqual({
      headers: ["d", "r"],
      rows: [["2026-01-02T03:04:05.000Z", "abc"]],
    });
  });

  it("keeps sheet row numbers across empty rows and drops trailing ones", async () => {
    const data = await xlsxOf((ws) => {
      ws.addRow(["a"]);
      ws.addRow(["x"]);
      ws.getRow(4).values = ["y"];
      ws.getRow(6).values = [];
      ws.getRow(6).commit?.();
    });
    expect((await parseSpreadsheet(data, XLSX)).rows).toEqual([["x"], [""], ["y"]]);
  });

  it("semicolon csv with BOM", async () => {
    const out = await parseSpreadsheet(csv("﻿Tên;Tuổi\r\nAn;7\r\nBình;8\r\n\r\n"), "text/csv");
    expect(out).toEqual({
      headers: ["Tên", "Tuổi"],
      rows: [
        ["An", "7"],
        ["Bình", "8"],
      ],
    });
  });

  it("csv quoted field with comma, doubled quote and newline", async () => {
    const out = await parseSpreadsheet(csv('a,b\n"x, ""y""\nz",2\n'), "text/csv");
    expect(out.rows).toEqual([['x, "y"\nz', "2"]]);
  });

  it("csv cells are unneutralized", async () => {
    const out = await parseSpreadsheet(csv("a\n'=1+1\n"), "text/csv");
    expect(out.rows).toEqual([["=1+1"]]);
  });

  it("csv with 5001 data rows throws too_many_rows", async () => {
    const lines = ["a", ...Array.from({ length: 5001 }, (_, i) => String(i))];
    await tooMany(parseSpreadsheet(csv(lines.join("\n")), "text/csv"));
    const ok = ["a", ...Array.from({ length: 5000 }, (_, i) => String(i))];
    expect((await parseSpreadsheet(csv(ok.join("\n")), "text/csv")).rows).toHaveLength(5000);
  });

  it("5001 rows throws too_many_rows", async () => {
    const data = await xlsxOf((ws) => {
      ws.addRow(["a"]);
      for (let i = 0; i < 5001; i++) ws.addRow([i]);
    });
    await tooMany(parseSpreadsheet(data, XLSX));
  });

  const tooWide = (e: unknown) => {
    expect(e).toBeInstanceOf(ValidationError);
    expect((e as ValidationError).issues).toEqual([{ path: "file", message: "too_many_columns" }]);
  };

  it("csv header of 201 columns throws too_many_columns, 200 is accepted", async () => {
    const head = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`).join(",");
    await parseSpreadsheet(csv(`${head(201)}\n1`), "text/csv").then(() => expect.unreachable(), tooWide);
    expect((await parseSpreadsheet(csv(`${head(200)}\n1`), "text/csv")).headers).toHaveLength(200);
  });

  it("xlsx header of 201 columns throws too_many_columns", async () => {
    const data = await xlsxOf((ws) => ws.addRow(Array.from({ length: 201 }, (_, i) => `c${i}`)));
    await parseSpreadsheet(data, XLSX).then(() => expect.unreachable(), tooWide);
  });

  it("csv data cells past the header width are dropped while parsing", async () => {
    const wide = Array.from({ length: 20_000 }, (_, i) => i % 10).join(",");
    const lines = ["a,b", ...Array.from({ length: 1000 }, () => wide)];
    vi.mocked(unneutralize).mockClear();
    const out = await parseSpreadsheet(csv(lines.join("\n")), "text/csv");
    // The parser unneutralizes only the cells it keeps: 2 header cells + 1000 rows x 2 header-width cells.
    expect(vi.mocked(unneutralize)).toHaveBeenCalledTimes(2 + 1000 * 2);
    expect(out.rows).toHaveLength(1000);
    expect(out.rows.every((r) => r.length === 2)).toBe(true);
    expect(out.rows[0]).toEqual(["0", "1"]);
  });

  it("xlsx cell at column XFD does not widen rows", async () => {
    const data = await xlsxOf((ws) => {
      ws.addRow(["a", "b"]);
      for (let i = 0; i < 20; i++) {
        const row = ws.addRow(["x", "y"]);
        row.getCell(16384).value = "far";
      }
    });
    const out = await parseSpreadsheet(data, XLSX);
    expect(out.rows).toHaveLength(20);
    expect(out.rows.every((r) => r.length === 2)).toBe(true);
  });

  it("rejects an unsupported mime", async () => {
    await expect(parseSpreadsheet(csv("a"), "application/pdf")).rejects.toBeInstanceOf(ValidationError);
  });
});

/** Minimal zip writer; `deflate` entries use method 8 so a tiny archive can claim a huge payload. */
function zipOf(entries: { name: string; data: Uint8Array; deflate?: boolean }[]): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const raw = Buffer.from(e.data);
    const body = e.deflate ? deflateRawSync(raw) : raw;
    const name = Buffer.from(e.name);
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(e.deflate ? 8 : 0, 4);
    shared.writeUInt16LE(0x21, 8);
    shared.writeUInt32LE(crc32(raw), 10);
    shared.writeUInt32LE(body.length, 14);
    shared.writeUInt32LE(raw.length, 18);
    shared.writeUInt16LE(name.length, 22);
    const sig = Buffer.alloc(4);
    sig.writeUInt32LE(0x04034b50);
    const local = Buffer.concat([sig, shared, name, body]);
    const csig = Buffer.alloc(4);
    csig.writeUInt32LE(0x02014b50);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([csig, Buffer.alloc(2, 20), shared, tail, name]));
    parts.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, end]));
}

async function tooLarge(p: Promise<unknown>) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ValidationError);
  expect((err as ValidationError).issues).toEqual([{ path: "file", message: "too_large" }]);
}

const OOXML = [
  { name: "[Content_Types].xml", data: csv('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>') },
  { name: "_rels/.rels", data: csv('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
  { name: "xl/workbook.xml", data: csv('<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>') },
  { name: "xl/_rels/workbook.xml.rels", data: csv('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>') },
];
const sheetXml = (rows: string) =>
  csv(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`);
const inl = (ref: string, v: string) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;

describe("zip bounds", () => {
  it("rejects an entry that inflates past the per-entry limit", async () => {
    const bomb = zipOf([...OOXML, { name: "xl/worksheets/sheet1.xml", data: new Uint8Array(21 * 1024 * 1024), deflate: true }]);
    expect(bomb.length).toBeLessThan(1024 * 1024);
    await tooLarge(parseSpreadsheet(bomb, XLSX));
  });

  it("rejects when the total inflated size passes the limit", async () => {
    const chunk = new Uint8Array(15 * 1024 * 1024);
    const entries = [1, 2, 3, 4].map((n) => ({ name: `xl/media/${n}.bin`, data: chunk, deflate: true }));
    await tooLarge(parseSpreadsheet(zipOf([...OOXML, ...entries]), XLSX));
  });

  it("rejects more than 100 entries", async () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ name: `x/${i}.txt`, data: csv("a") }));
    await tooLarge(parseSpreadsheet(zipOf(many), XLSX));
  });

  it("rejects a malformed archive", async () => {
    await tooLarge(parseSpreadsheet(csv("not a zip"), XLSX));
  });

  it("accepts a hand-built minimal xlsx", async () => {
    const data = zipOf([
      ...OOXML,
      { name: "xl/worksheets/sheet1.xml", data: sheetXml(`<row r="1">${inl("A1", "h")}</row><row r="2">${inl("A2", "v")}</row>`), deflate: true },
    ]);
    expect(await parseSpreadsheet(data, XLSX)).toEqual({ headers: ["h"], rows: [["v"]] });
  });

  it("an unlisted local entry outside the central directory is never read", async () => {
    const listed = zipOf([
      ...OOXML,
      { name: "xl/worksheets/sheet1.xml", data: sheetXml(`<row r="1">${inl("A1", "h")}</row><row r="2">${inl("A2", "v")}</row>`), deflate: true },
    ]);
    const hidden = zipOf([{ name: "xl/worksheets/sheet1.xml", data: new Uint8Array(80 * 1024 * 1024), deflate: true }]);
    const hiddenLocal = Buffer.from(hidden).subarray(0, Buffer.from(hidden).readUInt32LE(hidden.length - 22 + 16));
    const buf = Buffer.from(listed);
    const cdAt = buf.readUInt32LE(buf.length - 22 + 16);
    const patched = Buffer.concat([buf.subarray(0, cdAt), hiddenLocal, buf.subarray(cdAt)]);
    patched.writeUInt32LE(cdAt + hiddenLocal.length, patched.length - 22 + 16);
    const started = Date.now();
    expect(await parseSpreadsheet(new Uint8Array(patched), XLSX)).toEqual({ headers: ["h"], rows: [["v"]] });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("a sparse huge row number throws too_many_rows without looping", async () => {
    const data = zipOf([
      ...OOXML,
      { name: "xl/worksheets/sheet1.xml", data: sheetXml(`<row r="1">${inl("A1", "h")}</row><row r="2000000000">${inl("A2000000000", "v")}</row>`) },
    ]);
    const started = Date.now();
    await tooMany(parseSpreadsheet(data, XLSX));
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("headers", () => {
  const def: ImportDef<string> = {
    id: "t.i",
    label: "T",
    action: "t.a",
    columns: [
      { key: "title", headers: ["tieu de", "title"] },
      { key: "body", headers: ["noi dung"] },
    ],
    rowSchema: z.object({ title: z.string() }),
    commit: async () => ({ created: 0, updated: 0 }),
  };

  it("headers match without diacritics", () => {
    expect(normalizeHeader("  Tiêu ĐỀ ")).toBe("tieu de");
    expect(normalizeHeader("Đơn giá")).toBe("don gia");
    expect(mapHeaders(def, ["Nội dung", "Tiêu đề"])).toEqual({ title: 1, body: 0 });
  });

  it("lists every missing column", () => {
    try {
      mapHeaders(def, ["x"]);
      expect.unreachable();
    } catch (e) {
      expect((e as ValidationError).issues).toEqual([
        { path: "title", message: "missing_column" },
        { path: "body", message: "missing_column" },
      ]);
    }
  });
});

describe("parseSpreadsheet ragged", () => {
  const titled = "SAO KE\nNgay,Ghi co,Noi dung,Ref,Ten\n01/01/2027,500000,MUNGCUOI ABCDE,R1,An\n";

  it("csv keeps every column of every row when row 1 is a one-cell title", async () => {
    expect(await parseSpreadsheet(csv(titled), "text/csv", { ragged: true })).toEqual({
      headers: [],
      rows: [
        ["SAO KE"],
        ["Ngay", "Ghi co", "Noi dung", "Ref", "Ten"],
        ["01/01/2027", "500000", "MUNGCUOI ABCDE", "R1", "An"],
      ],
    });
  });

  it("without the option the header width still cuts the rows", async () => {
    expect(await parseSpreadsheet(csv(titled), "text/csv")).toEqual({
      headers: ["SAO KE"],
      rows: [["Ngay"], ["01/01/2027"]],
    });
  });

  it("csv keeps row gaps as empty rows and trims trailing blanks", async () => {
    const out = await parseSpreadsheet(csv("T\n\na,,\n,,\n"), "text/csv", { ragged: true });
    expect(out).toEqual({ headers: [], rows: [["T"], [], ["a"]] });
  });

  it("csv rejects a row wider than MAX_COLUMNS", async () => {
    const wide = Array.from({ length: 201 }, (_, i) => `c${i}`).join(",");
    await expect(parseSpreadsheet(csv(`T\n${wide}\n`), "text/csv", { ragged: true })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it("xlsx keeps every column when row 1 is a one-cell title", async () => {
    const data = await xlsxOf((ws) => {
      ws.addRow(["SAO KE"]);
      ws.addRow(["Ngay", "Ghi co", "Noi dung"]);
      ws.getRow(4).values = ["x", "1", "y"];
    });
    expect(await parseSpreadsheet(data, XLSX, { ragged: true })).toEqual({
      headers: [],
      rows: [["SAO KE"], ["Ngay", "Ghi co", "Noi dung"], [], ["x", "1", "y"]],
    });
  });
});
