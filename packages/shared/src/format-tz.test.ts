import { describe, expect, it } from "vitest";
import { formatDateIn, formatDateTimeIn, formatDateTimeLocale, formatVnd } from "./format.js";

describe("timezone-aware formatting", () => {
  it("formats in the given timezone", () => {
    const d = new Date("2026-01-31T17:30:00Z");
    expect(formatDateTimeIn(d, "Asia/Ho_Chi_Minh")).toBe("01/02/2026 00:30");
    expect(formatDateIn(d, "UTC")).toBe("31/01/2026");
  });

  it("formatDateTimeLocale keeps the vi form and writes ja as yyyy/MM/dd HH:mm", () => {
    const d = new Date("2026-03-09T18:05:00Z");
    expect(formatDateTimeLocale(d, "Asia/Ho_Chi_Minh", "vi")).toBe(formatDateTimeIn(d, "Asia/Ho_Chi_Minh"));
    expect(formatDateTimeLocale(d, "Asia/Tokyo", "ja")).toBe("2026/03/10 03:05");
    expect(formatDateTimeLocale(d, "UTC", "ja")).toBe("2026/03/09 18:05");
  });

  it("formats bigint VND", () => {
    expect(formatVnd(1234567n)).toBe(formatVnd(1234567));
  });
});
