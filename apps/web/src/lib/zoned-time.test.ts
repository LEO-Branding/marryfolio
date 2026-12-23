import { describe, expect, it } from "vitest";
import { toZonedInput, fromZonedInput } from "./zoned-time";

describe("zoned datetime-local values", () => {
  it("reads a datetime-local value as wall-clock time in the tenant time zone", () => {
    expect(fromZonedInput("2026-12-19T08:30", "Asia/Ho_Chi_Minh")?.toISOString()).toBe("2026-12-19T01:30:00.000Z");
    expect(fromZonedInput("2027-04-17T11:00", "Asia/Tokyo")?.toISOString()).toBe("2027-04-17T02:00:00.000Z");
  });

  it("handles a DST zone on both sides of the change", () => {
    expect(fromZonedInput("2027-01-15T12:00", "Europe/Berlin")?.toISOString()).toBe("2027-01-15T11:00:00.000Z");
    expect(fromZonedInput("2027-07-15T12:00", "Europe/Berlin")?.toISOString()).toBe("2027-07-15T10:00:00.000Z");
  });

  it("rejects malformed or impossible values", () => {
    for (const bad of ["", "2026-12-19", "2026-02-30T10:00", "2026-12-19T25:00", "x"]) {
      expect(fromZonedInput(bad, "Asia/Tokyo"), bad).toBeNull();
    }
  });

  it("formats a Date back into the input value in the time zone", () => {
    expect(toZonedInput(new Date("2026-12-19T01:30:00Z"), "Asia/Ho_Chi_Minh")).toBe("2026-12-19T08:30");
    expect(toZonedInput(new Date("2026-12-18T23:30:00Z"), "Asia/Tokyo")).toBe("2026-12-19T08:30");
  });
});
