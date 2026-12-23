import { describe, expect, it } from "vitest";
import { dayCanChi, formatAmLich, yearCanChi } from "./canchi.js";

describe("can chi", () => {
  it("names the year", () => {
    expect(yearCanChi(2026)).toBe("Bính Ngọ");
    expect(yearCanChi(1984)).toBe("Giáp Tý");
  });

  it("names the day", () => {
    expect(dayCanChi(2000, 1, 1)).toBe("Mậu Ngọ");
  });
});

describe("formatAmLich", () => {
  it("prints day, month and the year's can chi", () => {
    expect(formatAmLich({ year: 2026, month: 2, day: 12, leap: false })).toBe(
      "ngày 12 tháng 2 năm Bính Ngọ",
    );
  });

  it("marks a leap month", () => {
    expect(formatAmLich({ year: 2026, month: 2, day: 12, leap: true })).toBe(
      "ngày 12 tháng 2 nhuận năm Bính Ngọ",
    );
  });
});
