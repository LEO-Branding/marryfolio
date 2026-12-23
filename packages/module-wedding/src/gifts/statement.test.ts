import { ValidationError } from "@app/core";
import type { ParsedSheet } from "@app/core/import";
import { describe, expect, it } from "vitest";
import { STATEMENT_HEADER_ALIASES, cleanHeader, cleanText, parseAmount, parseStatement, parseStatementDate } from "./statement.js";

describe("parseAmount", () => {
  it.each([
    ["1.000.000", 1000000],
    ["1,000,000", 1000000],
    ["1,000,000.00", 1000000],
    ["1.000.000,00", 1000000],
    ["500000", 500000],
    ["500000.5", null],
    ["500000.00", 500000],
    ["10.5.0", null],
    ["1.0.0.0", null],
    ["1.000.00", null],
    ["1,000.000,00", null],
    ["1.000,000", null],
    ["12.34.567", null],
    ["1.5", null],
    ["(500,000)", -500000],
    ["VND 200,000", 200000],
    ["200.000 đ", 200000],
    ["-300000", -300000],
    ["+2,000,000", 2000000],
    ["abc", null],
    ["", null],
  ])("%s -> %s", (raw, expected) => {
    expect(parseAmount(raw)).toBe(expected);
  });

  it("rejects values beyond the safe integer range", () => {
    expect(parseAmount("99999999999999999999")).toBeNull();
  });
});

describe("parseStatementDate", () => {
  it.each([
    ["05/12/2026", "2026-12-05"],
    ["05/12/2026 14:03:11", "2026-12-05"],
    ["2026-12-05T00:00:00.000Z", "2026-12-05"],
    ["5-12-2026", "2026-12-05"],
    // Year first is unambiguous: Japanese bank exports write 2027/04/10.
    ["2027/04/10", "2027-04-10"],
    ["2027/4/1 10:15", "2027-04-01"],
    ["2027.04.10", "2027-04-10"],
    ["2027/02/30", null],
    ["31/02/2026", null],
    ["12/31/2026", null],
    ["", null],
    ["hello", null],
  ])("%s -> %s", (raw, expected) => {
    expect(parseStatementDate(raw)).toBe(expected);
  });
});

describe("cleanText", () => {
  it("strips control characters, collapses whitespace and caps length", () => {
    expect(cleanText("a\u0000b\u007f\n  c", 10)).toBe("ab c");
    expect(cleanText("  abcdefghij  ", 4)).toBe("abcd");
  });
});

describe("STATEMENT_HEADER_ALIASES", () => {
  it("never maps one cleaned alias to two columns", () => {
    const seen = new Map<string, string>();
    for (const [key, aliases] of Object.entries(STATEMENT_HEADER_ALIASES)) {
      for (const a of aliases) {
        const clean = cleanHeader(a);
        expect(seen.get(clean) ?? key, `${a} is both ${seen.get(clean)} and ${key}`).toBe(key);
        seen.set(clean, key);
      }
    }
  });

  it("matches a header with a voiced kana", () => {
    const out = parseStatement({ headers: ["取引日", "入金額", "摘要", "ご依頼人名"], rows: [["2027/04/10", "1", "x", "ﾔﾏﾀﾞ"]] });
    expect(out.rows).toMatchObject([{ payerName: "ﾔﾏﾀﾞ" }]);
  });
});

describe("parseStatement", () => {
  it("skips metadata rows and debit rows (VCB-like)", () => {
    const sheet: ParsedSheet = {
      headers: ["Tên tài khoản", "CONG TY X", "", "", ""],
      rows: [
        ["Số tài khoản", "0011", "", "", ""],
        ["Loại tiền", "VND", "", "", ""],
        ["Từ ngày", "01/12/2026", "", "", ""],
        ["", "", "", "", ""],
        ["Ngày giao dịch", "Số tham chiếu", "Số tiền ghi nợ", "Số tiền ghi có", "Mô tả"],
        ["05/12/2026", "FT001", "", "1.000.000", "MUNGCUOI K7M2Q"],
        ["06/12/2026", "FT002", "300.000", "", "rut tien"],
        ["07/12/2026", "FT003", "", "500,000.00", "chuc mung"],
      ],
    };
    const out = parseStatement(sheet);
    expect(out.rows.map((r) => [r.line, r.amount, r.date, r.bankRef])).toEqual([
      [7, 1000000, "2026-12-05", "FT001"],
      [9, 500000, "2026-12-07", "FT003"],
    ]);
    expect(out.rows[0]!.note).toBe("MUNGCUOI K7M2Q");
    expect(out.skipped).toBe(1);
    expect(out.errors).toEqual([]);
  });

  it("finds bilingual Vietcombank-style headers under a metadata block", () => {
    const out = parseStatement({
      headers: ["Tên tài khoản/Account name", "CONG TY X", "", "", ""],
      rows: [
        ["Số tài khoản/Account number", "0011", "", "", ""],
        ["", "", "", "", ""],
        [
          "Ngày GD/ TNX Date",
          "Số CT/ Doc No",
          "Số tiền ghi nợ/ Debit",
          "Số tiền ghi có/Credit",
          "Nội dung chi tiết/Transactions in detail",
        ],
        ["05/12/2026", "FT001", "", "1.000.000", "MUNGCUOI K7M2Q"],
        ["06/12/2026", "FT002", "300.000", "-", "rut tien"],
      ],
    });
    expect(out.errors).toEqual([]);
    expect(out.rows).toEqual([
      { line: 5, date: "2026-12-05", amount: 1000000, note: "MUNGCUOI K7M2Q", payerName: null, bankRef: "FT001" },
    ]);
    expect(out.skipped).toBe(1);
  });

  it("reads a Japanese bank export (お預入れ金額, お取引内容, 振込依頼人名)", () => {
    const out = parseStatement({
      headers: ["お取引日", "お引出し金額", "お預入れ金額", "お取引内容", "振込依頼人名"],
      rows: [
        ["2027/04/10", "", "10,000", "ｵｲﾜｲ XYQRG", "ｵｶﾞﾜ ｼｮｳﾀ"],
        ["2027/04/11", "3,000", "", "ATM", ""],
      ],
    });
    expect(out.errors).toEqual([]);
    expect(out.rows).toEqual([
      { line: 2, date: "2027-04-10", amount: 10000, note: "ｵｲﾜｲ XYQRG", payerName: "ｵｶﾞﾜ ｼｮｳﾀ", bankRef: null },
    ]);
    expect(out.skipped).toBe(1);
  });

  it.each([["入金額"], ["入金金額"], ["お預り金額"]])("takes %s as the credit column", (credit) => {
    const out = parseStatement({ headers: ["取引日", credit, "摘要", "振込人"], rows: [["2027/04/20", "20000", "ｹｯｺﾝｵｲﾜｲ", "ﾜﾀﾅﾍﾞ ｱﾔ"]] });
    expect(out.rows).toMatchObject([{ amount: 20000, payerName: "ﾜﾀﾅﾍﾞ ｱﾔ" }]);
  });

  it.each(["-", "—", "–"])("treats a %s placeholder in the credit cell as empty", (dash) => {
    const out = parseStatement({
      headers: ["Date", "Credit", "Description"],
      rows: [["05/12/2026", dash, "x"]],
    });
    expect(out.errors).toEqual([]);
    expect(out.skipped).toBe(1);
  });

  it("handles a signed single amount column", () => {
    const sheet: ParsedSheet = {
      headers: ["Date", "Amount", "Description"],
      rows: [
        ["2026-12-05", "+2,000,000", "a"],
        ["2026-12-05", "-300000", "b"],
        ["2026-12-05", "(450.000)", "c"],
      ],
    };
    const out = parseStatement(sheet);
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ line: 2, amount: 2000000, payerName: null, bankRef: null });
    expect(out.skipped).toBe(2);
  });

  it("records a bad date on a credit row and drops the row", () => {
    const out = parseStatement({
      headers: ["Date", "Amount", "Description"],
      rows: [["31/02/2026", "100000", "x"]],
    });
    expect(out.rows).toEqual([]);
    expect(out.errors).toEqual([{ line: 2, message: "bad_date" }]);
  });

  it("records an unparsable amount", () => {
    const out = parseStatement({
      headers: ["Date", "Amount", "Description"],
      rows: [["05/12/2026", "12.5", "x"]],
    });
    expect(out.errors).toEqual([{ line: 2, message: "bad_amount" }]);
  });

  it("keeps a row with an empty note and ignores fully empty rows", () => {
    const out = parseStatement({
      headers: ["Date", "Amount", "Description"],
      rows: [
        ["05/12/2026", "100000", ""],
        ["", "", ""],
      ],
    });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]!.note).toBe("");
    expect(out.skipped).toBe(0);
  });

  it("throws when no header row is found", () => {
    const run = () => parseStatement({ headers: ["a", "b"], rows: [["1", "2"]] });
    expect(run).toThrow(ValidationError);
    try {
      run();
    } catch (e) {
      expect((e as ValidationError).issues).toEqual([{ path: "file", message: "statement_header_not_found" }]);
    }
  });

  it("parses the DEMO-PLAN statement file", () => {
    const out = parseStatement({
      headers: ["Ngay giao dich", "So tien", "Noi dung", "Nguoi chuyen"],
      rows: [
        ["18/12/2026", "1000000", "MUNGCUOI 746M3 chuc mung hanh phuc", "DO MINH QUAN"],
        ["19/12/2026", "2000000", "MUNGCUOI 57HTA", "NGUYEN THI LAN"],
        ["19/12/2026", "1500000", "MUNGCUOI 8W26L", "LY GIA BAO"],
        ["20/12/2026", "1000000", "Chuc mung dam cuoi Khoa Ha", "NGUYEN VAN HUNG"],
        ["21/12/2026", "500000", "mungcuoi v7ssg5 tram nam hanh phuc", "TRINH VAN DUNG"],
      ],
    });
    expect(out.rows).toHaveLength(5);
    expect(out.rows[0]).toMatchObject({ date: "2026-12-18", amount: 1000000, payerName: "DO MINH QUAN" });
    expect(out.rows[4]).toMatchObject({ date: "2026-12-21", amount: 500000 });
  });
});

describe("direction (C/D) column", () => {
  it("keeps credit rows, skips debit rows and flags unknown values", () => {
    const out = parseStatement({
      headers: ["Ngày", "Số tiền", "C/D", "Nội dung", "Người chuyển"],
      rows: [
        ["05/12/2026", "500000", "C", "a", "A"],
        ["05/12/2026", "300000", "D", "b", "B"],
        ["05/12/2026", "1,000,000", "Cr", "c", "C"],
        ["05/12/2026", "100000", "X", "d", "D"],
      ],
    });
    expect(out.rows.map((r) => r.amount)).toEqual([500000, 1000000]);
    expect(out.skipped).toBe(1);
    expect(out.errors).toEqual([{ line: 5, message: "bad_direction" }]);
  });

  it("reads Nợ/Có with diacritics stripped", () => {
    const out = parseStatement({
      headers: ["Ngày giao dịch", "Số tiền", "Nợ/Có", "Diễn giải"],
      rows: [
        ["05/12/2026", "500000", "Có", "a"],
        ["05/12/2026", "300000", "Nợ", "b"],
      ],
    });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]).toMatchObject({ line: 2, amount: 500000 });
    expect(out.skipped).toBe(1);
    expect(out.errors).toEqual([]);
  });

  it("ignores the direction column when a credit column exists", () => {
    const out = parseStatement({
      headers: ["Ngày", "Ghi có", "C/D", "Nội dung"],
      rows: [["05/12/2026", "200000", "D", "a"]],
    });
    expect(out.rows).toHaveLength(1);
    expect(out.errors).toEqual([]);
  });

  it("keeps placeholder amount rows skipped rather than flagging the direction", () => {
    const out = parseStatement({
      headers: ["Ngày", "Số tiền", "C/D", "Nội dung"],
      rows: [["05/12/2026", "-", "", "a"]],
    });
    expect(out.skipped).toBe(1);
    expect(out.errors).toEqual([]);
  });

  it("resolves Debit/Credit and Nợ/Có to direction, Ghi nợ stays debit", () => {
    const parses = (h: string, value: string) =>
      parseStatement({ headers: ["Ngày", "Số tiền", h, "Nội dung"], rows: [["05/12/2026", "1000", value, "a"]] });
    // A debit value is skipped only when the header was read as the direction column.
    for (const h of ["Debit/Credit", "Nợ/Có", "C/D"]) {
      expect(parses(h, "Credit").rows, h).toHaveLength(1);
      expect(parses(h, "Debit"), h).toMatchObject({ rows: [], skipped: 1, errors: [] });
    }
    expect(STATEMENT_HEADER_ALIASES.debit).toContain("ghi no");
    expect(STATEMENT_HEADER_ALIASES.debit).not.toContain("debit credit");
  });

  it("leaves a descriptive transaction-type column alone", () => {
    for (const h of ["Loại GD", "Loại giao dịch", "Transaction type"]) {
      const out = parseStatement({
        headers: ["Ngày", "Số tiền", h, "Nội dung"],
        rows: [["05/12/2026", "500000", "Chuyển khoản", "MUNGCUOI K7M2Q"]],
      });
      expect(out, h).toMatchObject({ rows: [{ amount: 500000 }], errors: [] });
    }
  });
});
