import { describe, expect, it } from "vitest";
import { addDays, addMonths, daysBetween, isIsoDate, todayIn } from "./dates.js";

describe("addMonths", () => {
  it("clamps to month end", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
  });
  it("adds whole years and does not make the clamp sticky", () => {
    expect(addMonths("2026-03-15", 12)).toBe("2027-03-15");
    expect(addMonths("2026-01-31", 2)).toBe("2026-03-31");
  });
  it("rejects bad months and impossible dates", () => {
    expect(() => addMonths("2026-01-31", 0)).toThrow(RangeError);
    expect(() => addMonths("2026-01-31", -1)).toThrow(RangeError);
    expect(() => addMonths("2026-01-31", 1.5)).toThrow(RangeError);
    expect(() => addMonths("2026-02-30", 1)).toThrow(RangeError);
  });
});

describe("isIsoDate", () => {
  it("validates real calendar dates only", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-2-3")).toBe(false);
  });
});

describe("todayIn", () => {
  const now = new Date("2026-10-11T17:30:00Z");
  it("uses the tenant timezone", () => {
    expect(todayIn("Asia/Ho_Chi_Minh", now)).toBe("2026-10-12");
    expect(todayIn("UTC", now)).toBe("2026-10-11");
  });
  it("crosses a year boundary backwards in a western zone", () => {
    expect(todayIn("America/Los_Angeles", new Date("2026-01-01T03:00:00Z"))).toBe("2025-12-31");
  });
  it("rejects an unknown timezone", () => {
    expect(() => todayIn("Not/AZone", now)).toThrow(RangeError);
  });
});

describe("daysBetween", () => {
  it("counts whole days, signed", () => {
    expect(daysBetween("2026-10-11", "2026-10-12")).toBe(1);
    expect(daysBetween("2026-03-01", "2026-02-28")).toBe(-1);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
  });
});

describe("addDays", () => {
  it("crosses month, year and leap-day boundaries", () => {
    expect(addDays("2026-12-25", 15)).toBe("2027-01-09");
    expect(addDays("2028-02-20", 10)).toBe("2028-03-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("rejects a non-integer day count", () => {
    expect(() => addDays("2026-01-01", 1.5)).toThrow(RangeError);
  });
});
