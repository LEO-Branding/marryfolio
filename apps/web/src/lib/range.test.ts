import { describe, expect, it } from "vitest";
import { parseRange } from "./range";

describe("parseRange", () => {
  it("no header, or a unit other than bytes, means the whole file", () => {
    expect(parseRange(null, 1000)).toBeNull();
    expect(parseRange("items=0-5", 1000)).toBeNull();
  });

  it("parses closed, open-ended and suffix ranges", () => {
    expect(parseRange("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange("bytes=100-", 1000)).toEqual({ start: 100, end: 999 });
    expect(parseRange("bytes=-50", 1000)).toEqual({ start: 950, end: 999 });
  });

  it("clamps an end beyond the size and a suffix longer than the file", () => {
    expect(parseRange("bytes=900-5000", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange("bytes=-5000", 1000)).toEqual({ start: 0, end: 999 });
  });

  it("a range beyond the size or malformed is invalid", () => {
    for (const h of ["bytes=1000-", "bytes=2000-3000", "bytes=50-10", "bytes=-0", "bytes=-", "bytes=a-b", "bytes=0-1,5-6"]) {
      expect(parseRange(h, 1000), h).toBe("invalid");
    }
    expect(parseRange("bytes=0-", 0)).toBe("invalid");
  });
});
