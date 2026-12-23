import { describe, expect, it } from "vitest";
import { matchTransferNote, normalizeNote, type NoteMatch } from "./match.js";

const KNOWN = new Set(["K7M2Q", "AB3CD", "8W26P", "746M3"]);

const cases: Array<[string, NoteMatch]> = [
  ["MUNGCUOI K7M2Q", { kind: "code", code: "K7M2Q" }],
  ["Mừng cưới k7m2q", { kind: "code", code: "K7M2Q" }],
  ["NGUYEN VAN A chuyen tien MUNGCUOI K7M2Q FT24335123", { kind: "code", code: "K7M2Q" }],
  ["MBVCB.123.MUNGCUOI.K7M2Q.CT tu 0011", { kind: "code", code: "K7M2Q" }],
  ["MUNGCUOIK7M2Q", { kind: "code", code: "K7M2Q" }],
  ["MUNGCUOI 746M3 chuc mung hanh phuc", { kind: "code", code: "746M3" }],
  ["MUNGCUOIK7M2QFT2433", { kind: "suggested", code: "K7M2Q", reason: "no_boundary" }],
  ["MUNGCUOI 8W26L", { kind: "suggested", code: "8W26P", reason: "near_code" }],
  ["MUNGCUOI K7M2Q MUNGCUOI AB3CD", { kind: "ambiguous", codes: ["K7M2Q", "AB3CD"] }],
  ["MUNGCUOI ZZZZZ", { kind: "unknown_code", code: "ZZZZZ" }],
  ["MUNG CUOI CHUC MUNG", { kind: "none" }],
  ["Chuc mung dam cuoi Khoa Ha", { kind: "none" }],
  ["chuc mung K7M2Q", { kind: "suggested", code: "K7M2Q", reason: "bare_code" }],
  ["K7M2Q AB3CD", { kind: "ambiguous", codes: ["K7M2Q", "AB3CD"] }],
  ["ｵｲﾜｲ 746M3 ｵｶﾞﾜ", { kind: "suggested", code: "746M3", reason: "bare_code" }],
  ["chuc mung hanh phuc", { kind: "none" }],
  ["Mung cuoi Nam MUNGCUOI K7M2Q", { kind: "code", code: "K7M2Q" }],
  ["MUNGCUOI NAM MUNGCUOIK7M2QFT", { kind: "suggested", code: "K7M2Q", reason: "no_boundary" }],
  ["", { kind: "none" }],
  ["HAPPY", { kind: "none" }],
];

describe("matchTransferNote", () => {
  it.each(cases)("%j", (note, expected) => {
    expect(matchTransferNote(note, KNOWN)).toEqual(expected);
  });

  it("gives no single suggestion when two codes are one edit away", () => {
    const known = new Set(["K7M2Q", "K7M2R"]);
    expect(matchTransferNote("MUNGCUOI K7M2X", known)).toEqual({ kind: "unknown_code", code: "K7M2X" });
  });

  it("treats the same code seen twice as one target", () => {
    expect(matchTransferNote("MUNGCUOI K7M2Q MUNGCUOI K7M2Q", KNOWN)).toEqual({ kind: "code", code: "K7M2Q" });
  });
});

describe("normalizeNote", () => {
  it("strips diacritics, maps đ, uppercases and collapses separators", () => {
    expect(normalizeNote("  Mừng-cưới, đẹp!! k7m2q ")).toBe("MUNG CUOI DEP K7M2Q");
  });
});
