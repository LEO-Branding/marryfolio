import { describe, expect, it } from "vitest";
import {
  formatDate,
  formatDateIn,
  formatDateTimeFor,
  formatDateTimeIn,
  formatMinutes,
  formatNumber,
  formatVnd,
} from "./format";

describe("formatVnd", () => {
  it("groups thousands with dots", () => {
    expect(formatVnd(1500000)).toBe("1.500.000 ₫");
    expect(formatVnd(0)).toBe("0 ₫");
    expect(formatVnd(-2500000)).toBe("-2.500.000 ₫");
  });
});

describe("formatDate", () => {
  it("formats an IsoDate from its parts, no timezone shift", () => {
    expect(formatDate("2026-03-09", "Asia/Ho_Chi_Minh")).toBe("09/03/2026");
    expect(formatDate("2026-03-09", "Pacific/Honolulu")).toBe("09/03/2026");
  });
  it("formats a Date in the given zone", () => {
    // 18:00Z on the 9th is already the 10th at UTC+7, still the 9th at UTC-10.
    const d = new Date("2026-03-09T18:00:00Z");
    expect(formatDate(d, "Asia/Ho_Chi_Minh")).toBe("10/03/2026");
    expect(formatDate(d, "Pacific/Honolulu")).toBe("09/03/2026");
    expect(formatDateIn(d, "Asia/Ho_Chi_Minh")).toBe("10/03/2026");
  });
});

describe("formatDateTimeIn", () => {
  it("uses the tenant zone with a 24h clock", () => {
    const d = new Date("2026-03-09T18:05:00Z");
    expect(formatDateTimeIn(d, "Asia/Ho_Chi_Minh")).toBe("10/03/2026 01:05");
    expect(formatDateTimeIn(d, "UTC")).toBe("09/03/2026 18:05");
  });
});

describe("formatDateTimeFor", () => {
  const d = new Date("2026-03-09T18:05:00Z");
  it("keeps the vi output of formatDateTimeIn", () => {
    expect(formatDateTimeFor(d, "Asia/Ho_Chi_Minh", "vi")).toBe("10/03/2026 01:05");
  });
  it("formats ja in the tenant zone as yyyy/MM/dd HH:mm", () => {
    expect(formatDateTimeFor(d, "Asia/Tokyo", "ja")).toBe("2026/03/10 03:05");
    expect(formatDateTimeFor(d, "UTC", "ja")).toBe("2026/03/09 18:05");
  });
});

describe("formatNumber", () => {
  it("groups thousands with dots", () => {
    expect(formatNumber(1234567)).toBe("1.234.567");
  });
});

describe("formatMinutes", () => {
  it.each([
    [0, "0h"],
    [45, "0h45"],
    [90, "1h30"],
    [120, "2h"],
    [605, "10h05"],
  ])("%i -> %s", (m, out) => {
    expect(formatMinutes(m)).toBe(out);
  });
});
