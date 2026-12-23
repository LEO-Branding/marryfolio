import { describe, expect, it } from "vitest";
import { parsePrintQuery, parsePrintQueryLenient, printQueryString } from "./print-query";

const q = (s: string) => parsePrintQuery(new URLSearchParams(s));
const ID = "0b7f3c2e-1d4a-4f5b-9c8d-7e6f5a4b3c2d";

describe("parsePrintQuery", () => {
  it("defaults to a5, part 1, no bleed, no guest, no filter", () => {
    expect(q("")).toEqual({ format: "a5", copy: "guest", bleed: false, part: 1, guestId: null, filter: { side: undefined, group: undefined, status: undefined } });
  });

  it("reads every field", () => {
    expect(q(`format=a5-fold&bleed=1&part=3&guest=${ID}&side=bride&group=B%E1%BA%A1n&status=pending`)).toEqual({
      format: "a5-fold",
      copy: "guest",
      bleed: true,
      part: 3,
      guestId: ID,
      filter: { side: "bride", group: "Bạn", status: "pending" },
    });
  });

  it.each(["format=a4", "part=0", "part=1.5", "part=-1", "part=1001", "part=abc", "guest=../x", "bleed=yes", "bleed=0"])(
    "rejects %s",
    (s) => expect(q(s)).toBeNull(),
  );
});

describe("parsePrintQuery copy", () => {
  it("copy=shared parses; any other copy value is null", () => {
    expect(q("format=lg2&copy=shared&bleed=1")).toEqual({
      format: "lg2",
      copy: "shared",
      bleed: true,
      part: 1,
      guestId: null,
      filter: { side: undefined, group: undefined, status: undefined },
    });
    expect(q("copy=guest")).toBeNull();
    expect(q("copy=")).toBeNull();
    expect(q("copy=Shared")).toBeNull();
  });

  it.each([`copy=shared&guest=${ID}`, "copy=shared&part=1", "copy=shared&part=2", "copy=shared&side=bride", "copy=shared&group=x", "copy=shared&status=pending"])(
    "shared with guest, part or a filter is null (strict): %s",
    (s) => expect(q(s)).toBeNull(),
  );
});

describe("parsePrintQueryLenient", () => {
  const lenient = (s: string) => parsePrintQueryLenient(new URLSearchParams(s));

  it("with copy=shared drops guest, part and filters and keeps copy", () => {
    expect(lenient(`format=lg2&copy=shared&guest=${ID}&part=2&side=bride&group=x&status=pending`)).toEqual({
      format: "lg2",
      copy: "shared",
      bleed: false,
      part: 1,
      guestId: null,
      filter: { side: undefined, group: undefined, status: undefined },
    });
  });

  it("drops only the malformed parameters and keeps the guest", () => {
    expect(lenient(`guest=${ID}&bleed=yes&format=a6&part=0`)).toEqual({
      format: "a6",
      copy: "guest",
      bleed: false,
      part: 1,
      guestId: ID,
      filter: { side: undefined, group: undefined, status: undefined },
    });
  });

  it("equals the strict parse for a valid query", () => {
    expect(lenient(`format=a5-fold&bleed=1&part=2&side=bride`)).toEqual(q(`format=a5-fold&bleed=1&part=2&side=bride`));
  });
});

describe("printQueryString", () => {
  it("round-trips through parsePrintQuery and leaves out defaults and empty filters", () => {
    const parsed = q(`format=a6&bleed=1&part=2&side=groom`)!;
    expect(printQueryString(parsed)).toBe("format=a6&bleed=1&part=2&side=groom");
    expect(printQueryString({ ...parsed, bleed: false, part: 1, filter: {} })).toBe("format=a6");
    expect(q(printQueryString(parsed))).toEqual(parsed);
  });

  it("shared writes copy=shared and drops guest, filters and part", () => {
    const s = printQueryString({ format: "lg2", copy: "shared", bleed: true, part: 3, guestId: ID, filter: { side: "bride", group: "x", status: "pending" } });
    expect(s).toBe("format=lg2&copy=shared&bleed=1");
    expect(q(s)).toMatchObject({ copy: "shared", format: "lg2", bleed: true });
  });
});
