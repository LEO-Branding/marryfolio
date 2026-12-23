import { describe, expect, it } from "vitest";
import { formatMoney, formatVnd } from "./format.js";
import { formatViDate } from "./dates.js";

describe("formatMoney", () => {
  it("formats VND with the same output as formatVnd", () => {
    expect(formatMoney(1500000, "VND")).toBe("1.500.000 ₫");
    expect(formatMoney(0, "VND")).toBe("0 ₫");
    expect(formatMoney(-5000, "VND")).toBe("-5.000 ₫");
    expect(formatMoney(1234.9, "VND")).toBe("1.234 ₫");
  });

  it("formats JPY with comma grouping and a 円 suffix", () => {
    expect(formatMoney(300000, "JPY")).toBe("300,000円");
  });

  it("formats other currencies with comma grouping and the code appended", () => {
    expect(formatMoney(250, "USD")).toBe("250 USD");
    expect(formatMoney(1234567, "USD")).toBe("1,234,567 USD");
  });
});

describe("formatVnd", () => {
  it("groups thousands with dots", () => {
    expect(formatVnd(1500000)).toBe("1.500.000 ₫");
    expect(formatVnd(1200000)).toBe("1.200.000 ₫");
    expect(formatVnd(0)).toBe("0 ₫");
    expect(formatVnd(999)).toBe("999 ₫");
    expect(formatVnd(-2500000)).toBe("-2.500.000 ₫");
  });
});

describe("formatViDate", () => {
  it("renders dd/mm/yyyy", () => {
    expect(formatViDate("2026-11-12")).toBe("12/11/2026");
  });
});
