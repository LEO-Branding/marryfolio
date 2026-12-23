import { describe, expect, it } from "vitest";
import { filterGuests } from "./guest-filter";

const guests = [
  { id: "a", displayName: "Lan", inviteCode: "K7M2Q", side: "groom", groupLabel: "Bạn" },
  { id: "b", displayName: "Minh", inviteCode: null, side: "bride", groupLabel: "Bạn" },
  { id: "c", displayName: "Hùng", inviteCode: "ZZ3X4", side: "groom", groupLabel: null },
];
const statuses = new Map<string, "pending" | "attending" | "declined">([
  ["a", "attending"],
  ["b", "declined"],
]);
const ids = (f: Parameters<typeof filterGuests>[2]) => filterGuests(guests, statuses, f).map((g) => g.id);

describe("filterGuests", () => {
  it("no criteria keeps everyone", () => {
    expect(ids({})).toEqual(["a", "b", "c"]);
    expect(ids({ side: "", group: "", status: "" })).toEqual(["a", "b", "c"]);
  });

  it("filters by side, group and status together", () => {
    expect(ids({ side: "groom" })).toEqual(["a", "c"]);
    expect(ids({ group: "Bạn" })).toEqual(["a", "b"]);
    expect(ids({ side: "groom", status: "attending" })).toEqual(["a"]);
  });

  it("a guest without an answer is pending", () => {
    expect(ids({ status: "pending" })).toEqual(["c"]);
  });

  it("a text query matches the invite code or the name, ignoring case and surrounding space", () => {
    expect(ids({ q: "k7m2q" })).toEqual(["a"]);
    expect(ids({ q: "  K7M " })).toEqual(["a"]);
    expect(ids({ q: "minh" })).toEqual(["b"]);
    expect(ids({ q: "nobody" })).toEqual([]);
    expect(ids({ q: "  " })).toEqual(["a", "b", "c"]);
  });

  it("an unknown status value is ignored", () => {
    expect(ids({ status: "bogus" })).toEqual(["a", "b", "c"]);
  });
});
